#!/usr/bin/env python3
"""Create a local-only, approval-gated campaign plan without rendering or posting media."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
MAX_DRAFTS = 1000
ANGLES = (
    ("product_spotlight", "Take a closer look at {name}."),
    ("space_planning", "Planning a refresh? Explore {name}."),
    ("feature_review", "Review the listed details for {name}."),
    ("shopping_checklist", "Comparing options? Add {name} to your shortlist."),
    ("availability_question", "Interested in {name}? Ask us about current availability."),
    ("delivery_question", "Ask us about delivery options for {name} and your location."),
    ("product_detail", "One detail worth checking before choosing {name}."),
    ("price_check", "Check the current listed price for {name}."),
    ("buyer_question", "Have a question about {name}? Contact our team."),
    ("catalog_browse", "See the product details and images for {name}."),
)
IMAGE_PLATFORMS = ("facebook_feed", "instagram_feed", "whatsapp_status")
VIDEO_PLATFORMS = ("facebook_reels", "instagram_reels", "tiktok", "youtube_shorts")


def product_fact(product, variant):
    highlights = [str(value).strip() for value in product.get("highlights", []) if str(value).strip()]
    if highlights:
        return highlights[variant % len(highlights)]
    for key in ("material", "dimensions", "colors"):
        value = product.get(key)
        if value:
            return str(value).strip()
    description = str(product.get("description") or "").strip()
    return description.splitlines()[0][:180] if description else "See the product page for details."


def format_price(value):
    try:
        amount = int(value)
    except (TypeError, ValueError):
        return "Ask us for current pricing."
    return f"Listed price: GH₵{amount:,}." if amount > 0 else "Ask us for current pricing."


def build_drafts(products, business, count):
    if not 1 <= count <= MAX_DRAFTS:
        raise ValueError(f"count must be between 1 and {MAX_DRAFTS}")

    products = sorted(
        (product for product in products if product.get("id") and product.get("name")),
        key=lambda product: product["id"],
    )
    if not products:
        raise ValueError("No products with an id and name were found")
    without_images = [product["id"] for product in products if not product.get("images")]
    if without_images:
        raise ValueError(f"Products are missing primary images: {', '.join(without_images)}")

    website = (business.get("website") or "https://favisionenterprize.github.io").rstrip("/")
    whatsapp = business.get("whatsapp") or "the business WhatsApp number"
    drafts = []
    for index in range(count):
        product_index = index % len(products)
        variant = index // len(products)
        product = products[product_index]
        product_id = product["id"]
        name = product["name"].split(" — ")[0].split(" – ")[0]
        angle_id, hook_template = ANGLES[variant % len(ANGLES)]
        angle_number = variant + 1
        is_video = index % 2 == 1
        proof_point = product_fact(product, variant)
        platform_pool = VIDEO_PLATFORMS if is_video else IMAGE_PLATFORMS
        platform = platform_pool[(variant + product_index) % len(platform_pool)]
        product_url = f"{website}/p/{product_id}.html"
        caption = (
            f"{hook_template.format(name=name)} "
            f"{proof_point} {format_price(product.get('price_ghs'))} "
            f"See product details: {product_url} "
            f"WhatsApp {whatsapp} to confirm current price, availability and delivery."
        )
        draft = {
            "id": f"FAV-CMP-{index + 1:04d}",
            "product_id": product_id,
            "product_name": name,
            "variant": angle_number,
            "angle": angle_id,
            "format": "short_video" if is_video else "image",
            "platform": platform,
            "hook": hook_template.format(name=name),
            "proof_point": proof_point,
            "caption": caption,
            "cta": "Check current price and availability",
            "destination": product_url,
            "source_image": (product.get("images") or [None])[0],
            "media_status": "not_rendered",
            "approval_status": "pending",
            "status": "draft",
            "published": False,
        }
        if is_video:
            draft["video_brief"] = {
                "duration_seconds": 12,
                "scenes": [
                    {"seconds": "0-2", "direction": "Show the product and hook."},
                    {"seconds": "2-9", "direction": f"Show the product detail: {proof_point}"},
                    {"seconds": "9-12", "direction": "Show the product link and WhatsApp CTA."},
                ],
            }
        drafts.append(draft)
    return drafts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=MAX_DRAFTS, help=f"draft count (1-{MAX_DRAFTS})")
    parser.add_argument(
        "--output",
        type=Path,
        default=ROOT / "cache" / "campaign-drafts" / "fa-vision-1000-drafts.json",
        help="output path; defaults to an ignored local cache directory",
    )
    parser.add_argument("--overwrite", action="store_true", help="replace an existing output file")
    args = parser.parse_args()

    if not 1 <= args.count <= MAX_DRAFTS:
        parser.error(f"--count must be between 1 and {MAX_DRAFTS}")
    if args.output.exists() and not args.overwrite:
        parser.error(f"{args.output} already exists; choose another path or pass --overwrite")

    products = json.loads((ROOT / "data" / "products.json").read_text(encoding="utf-8"))
    business = json.loads((ROOT / "data" / "business.json").read_text(encoding="utf-8"))
    drafts = build_drafts(products, business, args.count)
    missing_images = [
        draft["source_image"]
        for draft in drafts
        if not (ROOT / draft["source_image"]).is_file()
    ]
    if missing_images:
        parser.error(f"Source image does not exist: {missing_images[0]}")
    image_count = sum(draft["format"] == "image" for draft in drafts)
    video_count = len(drafts) - image_count
    plan = {
        "schema_version": 1,
        "campaign": {
            "id": "fa-vision-1000",
            "status": "draft",
            "approval_required": True,
            "auto_render": False,
            "auto_publish": False,
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "target_count": args.count,
        "format_counts": {"image": image_count, "short_video": video_count},
        "drafts": drafts,
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"Wrote {len(drafts)} local drafts ({image_count} image, {video_count} short-video); "
        f"no media rendered or published: {args.output}"
    )


if __name__ == "__main__":
    main()
