import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageChops

from make_christmas_ads import christmas_version, iter_source_assets


class ChristmasAdTests(unittest.TestCase):
    def test_christmas_version_preserves_canvas_and_adds_a_festive_footer(self):
        source = Image.new("RGB", (1080, 1350), (210, 220, 230))
        original = source.copy()
        result = christmas_version(source)

        self.assertEqual(result.size, source.size)
        self.assertIsNone(ImageChops.difference(source, original).getbbox())
        self.assertGreater(result.getpixel((540, 1238))[0], result.getpixel((540, 1238))[1] * 2)
        self.assertGreater(result.getpixel((540, 1348))[1], result.getpixel((540, 1348))[0])
        self.assertEqual(result.getpixel((26, 90)), (255, 67, 68))
        self.assertIsNotNone(ImageChops.difference(result, source).getbbox())

    def test_source_discovery_includes_rendered_ad_folders_but_not_inputs_or_outputs(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in (
                "fav-001.jpg",
                "models/tile-fav-001.jpg",
                "box/box-fav-001-story.jpg",
                "src/fav-001.jpg",
                "christmas/fav-001.jpg",
            ):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()

            paths = [path.relative_to(root).as_posix() for path in iter_source_assets(root)]

        self.assertEqual(paths, ["box/box-fav-001-story.jpg", "fav-001.jpg", "models/tile-fav-001.jpg"])


if __name__ == "__main__":
    unittest.main()
