import { logServerError } from "@/lib/server-log.mjs";
import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAdminSession } from "@/lib/auth";
import { isSameOriginMutation, readBoundedJson } from "@/lib/request-security.mjs";
import { AdminProductInputError, classifyAdminProductError } from "@/lib/admin-product-errors.mjs";
import { normalizeImageUrl, isValidImageUrl } from "@/lib/imageUrl.mjs";

function parseProduct(body: Record<string, unknown>) {
  const name = String(body.name ?? "").trim();
  const slug = String(body.slug ?? "").trim().toLowerCase();
  const sku = String(body.sku ?? "").trim().toUpperCase();
  const category = String(body.category ?? "").trim();
  const imageUrl = normalizeImageUrl(String(body.imageUrl ?? ""));
  const basePrice = Number(body.basePrice);
  const stockQuantity = Number(body.stockQuantity);
  if (!name || !slug || !sku || !category || !imageUrl || !Number.isInteger(basePrice) || basePrice < 0 || !Number.isInteger(stockQuantity) || stockQuantity < 0) throw new AdminProductInputError("Name, slug, SKU, category, image, valid price, and non-negative inventory are required.");
  if (!isValidImageUrl(imageUrl)) throw new AdminProductInputError("Product image must be a valid URL, path starting with /, or uploaded image.");
  if (imageUrl.startsWith("data:") && imageUrl.length > 3_500_000) throw new AdminProductInputError("Please choose an image smaller than 2.5 MB.");
  const original = body.originalPrice === "" || body.originalPrice == null ? null : Number(body.originalPrice);
  if (original !== null && (!Number.isInteger(original) || original < 0)) throw new AdminProductInputError("Original price must be a valid amount.");
  const additionalImages = (() => {
    if (Array.isArray(body.additionalImages)) {
      return JSON.stringify(
        body.additionalImages
          .map((img) => (typeof img === "string" ? normalizeImageUrl(img) : ""))
          .filter(isValidImageUrl),
      );
    }
    if (typeof body.additionalImages === "string" && body.additionalImages.trim()) {
      try {
        const parsed = JSON.parse(body.additionalImages.trim());
        if (Array.isArray(parsed)) {
          return JSON.stringify(
            parsed
              .map((img) => (typeof img === "string" ? normalizeImageUrl(img) : ""))
              .filter(isValidImageUrl),
          );
        }
      } catch {
        // Ignore malformed additionalImages JSON
      }
    }
    return "[]";
  })();

  return {
    name, slug, sku, category, imageUrl,
    additionalImages,
    shortDescription: String(body.shortDescription ?? "").trim(), description: String(body.description ?? "").trim(),
    basePrice, originalPrice: original, stockQuantity,
    lowStockThreshold: Math.max(0, Math.floor(Number(body.lowStockThreshold) || 0)),
    isAvailable: body.isAvailable === true || body.isAvailable === "true",
    isFeatured: body.isFeatured === true || body.isFeatured === "true",
    highlights: String(body.highlights ?? "").trim() || null,
    ingredients: String(body.ingredients ?? "").trim() || null, nutritionalInfo: String(body.nutritionalInfo ?? "").trim() || null,
    storage: String(body.storage ?? "").trim() || null, allergens: String(body.allergens ?? "").trim() || null,
    deliveryNotes: String(body.deliveryNotes ?? "").trim() || null, seoTitle: String(body.seoTitle ?? "").trim() || null,
    seoDesc: String(body.seoDesc ?? "").trim() || null,
    tags: JSON.stringify(String(body.tags ?? "").split(",").map((tag) => tag.trim()).filter(Boolean)),
    packSize: String(body.packSize ?? "").trim() || "Standard",
  };
}

function isValidObjectId(str: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(str);
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const isHexId = isValidObjectId(id);
    const parsed = await readBoundedJson(request, 15_000_000);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) return NextResponse.json({ error: "Product data must be a JSON object." }, { status: 400 });
    const { packSize, ...data } = parseProduct(parsed.value as Record<string, unknown>);
    let previousSlug: string | null = null;
    const updated = await prisma.$transaction(async (tx) => {
      let existing = isHexId ? await tx.product.findUnique({ where: { id } }) : null;
      if (!existing && data.slug) {
        existing = await tx.product.findUnique({ where: { slug: data.slug } });
      }
      if (!existing && data.sku) {
        existing = await tx.product.findUnique({ where: { sku: data.sku } });
      }
      previousSlug = existing?.slug || null;

      let product;
      if (existing) {
        product = await tx.product.update({
          where: { id: existing.id },
          data,
        });
      } else {
        product = await tx.product.create({
          data: {
            ...(isHexId ? { id } : {}),
            ...data,
          },
        });
      }

      const variants = await tx.productVariant.findMany({ where: { productId: product.id }, orderBy: { id: "asc" } });
      const primaryVariant = variants[0];
      if (primaryVariant) {
        await tx.productVariant.update({
          where: { id: primaryVariant.id },
          data: {
            name: packSize,
            packSize,
            price: data.basePrice,
            originalPrice: data.originalPrice,
            stockQuantity: data.stockQuantity,
            isAvailable: data.isAvailable,
          },
        });
      } else {
        await tx.productVariant.create({
          data: {
            productId: product.id,
            name: packSize,
            packSize,
            price: data.basePrice,
            originalPrice: data.originalPrice,
            stockQuantity: data.stockQuantity,
            isAvailable: data.isAvailable,
          },
        });
      }
      return product;
    });

    try {
      const settings = await prisma.storeSettings.findUnique({ where: { id: "default" } });
      const currentCats = settings?.storeCategories || ["Makhana", "Nuts", "Pantry"];
      if (data.category && !currentCats.some((c) => c.toLowerCase() === data.category.toLowerCase())) {
        await prisma.storeSettings.upsert({
          where: { id: "default" },
          update: { storeCategories: [...currentCats, data.category] },
          create: { storeCategories: [...currentCats, data.category] },
        });
      }
    } catch {}

    revalidateTag("store-products", { expire: 0 });
    revalidateTag(`product-${updated.slug}`, { expire: 0 });
    if (previousSlug && previousSlug !== updated.slug) {
      revalidateTag(`product-${previousSlug}`, { expire: 0 });
      revalidatePath(`/products/${previousSlug}`);
    }
    revalidateTag("store-settings", { expire: 0 });
    revalidatePath("/admin/products"); revalidatePath("/products"); revalidatePath(`/products/${updated.slug}`); revalidatePath("/"); revalidatePath("/", "layout");
    return NextResponse.json({ success: true });
  } catch (error) {
    const result = classifyAdminProductError(error);
    if (result.status === 500) console.error("security.admin_product.update_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ error: result.message }, { status: result.status });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const isHexId = isValidObjectId(id);
    const product = await prisma.$transaction(async (tx) => {
      let existing = isHexId ? await tx.product.findUnique({ where: { id } }) : null;
      if (!existing) {
        existing = await tx.product.findFirst({ where: { OR: [{ slug: id }, { sku: id }] } });
      }
      if (!existing) throw new Error("PRODUCT_NOT_FOUND");
      const targetId = existing.id;
      await tx.orderItem.updateMany({
        where: { productId: targetId },
        data: {
          productId: null,
          variantId: null,
          productName: existing.name,
          productSlug: existing.slug,
          productImageUrl: existing.imageUrl.startsWith("data:") ? null : existing.imageUrl,
        },
      });
      const settings = await tx.storeSettings.findUnique({ where: { id: "default" } });
      if (settings) {
        const comboProductIds = settings.comboProductIds.filter((productId) => productId !== targetId);
        if (settings.heartProductId === targetId || settings.featuredProductId === targetId || comboProductIds.length !== settings.comboProductIds.length) {
          await tx.storeSettings.update({
            where: { id: settings.id },
            data: {
              ...(settings.heartProductId === targetId ? { heartProductId: null } : {}),
              ...(settings.featuredProductId === targetId ? { featuredProductId: null } : {}),
              ...(comboProductIds.length !== settings.comboProductIds.length ? { comboProductIds } : {}),
            },
          });
        }
      }
      await tx.productVariant.deleteMany({ where: { productId: targetId } });
      await tx.product.delete({ where: { id: targetId } });
      return existing;
    });
    revalidateTag("store-products", { expire: 0 });
    revalidateTag(`product-${product.slug}`, { expire: 0 });
    revalidateTag("store-settings", { expire: 0 });
    revalidatePath("/admin/products"); revalidatePath("/admin/settings"); revalidatePath("/products"); revalidatePath(`/products/${product.slug}`); revalidatePath("/"); revalidatePath("/", "layout");
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Error && error.message === "PRODUCT_NOT_FOUND") return NextResponse.json({ error: "Product not found." }, { status: 404 });
    logServerError("security.admin/products.id.failed", error);
    return NextResponse.json({ error: "Could not delete product. Refresh and try again." }, { status: 500 });
  }
}
