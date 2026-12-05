import unittest

from generate_campaign_drafts import MAX_DRAFTS, build_drafts


PRODUCTS = [
    {
        "id": "FAV-002",
        "name": "Dining Set — Six Chairs",
        "price_ghs": 2500,
        "highlights": ["Six chairs", "Glass top"],
        "images": ["assets/images/products/fav-002.jpg"],
    },
    {
        "id": "FAV-001",
        "name": "Sofa Set",
        "price_ghs": 1800,
        "highlights": ["Upholstered seats"],
        "images": ["assets/images/products/fav-001.jpg"],
    },
    {
        "id": "FAV-003",
        "name": "Office Chair",
        "price_ghs": 900,
        "highlights": ["Adjustable height"],
        "images": ["assets/images/products/fav-003.jpg"],
    },
]
BUSINESS = {
    "website": "https://example.test/",
    "whatsapp": "+233200000000",
}


class CampaignDraftTests(unittest.TestCase):
    def test_exact_count_balanced_formats_and_unique_ids(self):
        drafts = build_drafts(PRODUCTS, BUSINESS, 1000)

        self.assertEqual(len(drafts), 1000)
        self.assertEqual(len({draft["id"] for draft in drafts}), 1000)
        self.assertEqual(sum(draft["format"] == "image" for draft in drafts), 500)
        self.assertEqual(sum(draft["format"] == "short_video" for draft in drafts), 500)

    def test_every_item_stays_draft_only_and_video_has_a_brief(self):
        drafts = build_drafts(PRODUCTS, BUSINESS, 6)

        for draft in drafts:
            self.assertEqual(draft["status"], "draft")
            self.assertEqual(draft["approval_status"], "pending")
            self.assertEqual(draft["media_status"], "not_rendered")
            self.assertFalse(draft["published"])
            self.assertIn(draft["product_id"], {"FAV-001", "FAV-002", "FAV-003"})
            self.assertIn("current price", draft["caption"])
            self.assertIn("WhatsApp", draft["caption"])
            if draft["format"] == "short_video":
                self.assertEqual(len(draft["video_brief"]["scenes"]), 3)

    def test_rejects_counts_outside_supported_range(self):
        for count in (0, MAX_DRAFTS + 1):
            with self.subTest(count=count), self.assertRaises(ValueError):
                build_drafts(PRODUCTS, BUSINESS, count)


if __name__ == "__main__":
    unittest.main()
