"""Offline tests for og_preview.py (fake S3, real ffmpeg on a sample MP4)."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import og_preview as og  # noqa: E402

U = "1b9fe066-15b8-4239-b19c-ec5830b97ba6"
KEY = f"u/{U}/1797605731081-o6igiwdk.mp4"
PUB = "https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev"


class ClientError(Exception):
    def __init__(self, code, status):
        super().__init__(code)
        self.response = {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}


class FakeS3:
    def __init__(self, objects=None):
        self.objects = dict(objects or {})
        self.puts = []
        self.deletes = []

    def head_object(self, Bucket, Key):
        if (Bucket, Key) not in self.objects:
            raise ClientError("404", 404)
        data = self.objects[(Bucket, Key)]
        return {"ContentLength": len(data)}

    def download_file(self, Bucket, Key, path):
        Path(path).write_bytes(self.objects[(Bucket, Key)])

    def put_object(self, Bucket, Key, Body, **kw):
        if kw.get("IfNoneMatch") == "*" and (Bucket, Key) in self.objects:
            raise ClientError("PreconditionFailed", 412)
        data = Body if isinstance(Body, bytes) else Body.read()
        self.objects[(Bucket, Key)] = data
        self.puts.append((Bucket, Key, kw))

    def get_object(self, Bucket, Key):
        if (Bucket, Key) not in self.objects:
            raise ClientError("NoSuchKey", 404)
        return {"Body": Body(self.objects[(Bucket, Key)])}

    def delete_object(self, **kw):
        self.deletes.append(kw)


class KeyTests(unittest.TestCase):
    def test_accepts_flyer_keys_and_urls(self):
        self.assertEqual(og.resolve_source_key(KEY), KEY)
        self.assertEqual(og.resolve_source_key(url=f"{PUB}/{KEY}"), KEY)
        self.assertEqual(og.resolve_source_key(url=f"https://media.highenergy.app/{KEY}?x=1"), KEY)
        self.assertEqual(og.resolve_source_key("flyers/552742ab-024b-4184-9423-0a79ceb35ddf/abc123.mp4"),
                         "flyers/552742ab-024b-4184-9423-0a79ceb35ddf/abc123.mp4")
        self.assertEqual(og.resolve_source_key(url=f"https://0c44f416f60da51fd123e92240817b60.r2.cloudflarestorage.com/high-energy-media/{KEY}"), KEY)

    def test_preview_name(self):
        self.assertEqual(og.preview_key_for(KEY), f"u/{U}/1797605731081-o6igiwdk-og.mp4")

    def test_rejects_bad_inputs(self):
        bad_keys = [
            f"u/{U}/1797605731081-o6igiwdk-og.mp4",
            f"u/{U}/clip.mov",
            f"u/{U}/pic.jpg",
            "../etc/passwd.mp4",
            f"u/{U}/../../x.mp4",
            "/u/x.mp4",
            f"u//{U}/x.mp4",
            f"events/552742ab-024b-4184-9423-0a79ceb35ddf/recap/video/{U}-1-a.mp4",
            "avatars/x/y.mp4",
            "",
        ]
        for k in bad_keys:
            with self.assertRaises(og.PreviewKeyError, msg=k):
                og.resolve_source_key(k)
        for url in [
            f"https://example.com/{KEY}",
            f"http://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/{KEY}",
            f"https://0c44f416f60da51fd123e92240817b60.r2.cloudflarestorage.com/high-energy-private/{KEY}",
            f"https://0c44f416f60da51fd123e92240817b60.r2.cloudflarestorage.com/modal/{KEY}",
        ]:
            with self.assertRaises(og.PreviewKeyError, msg=url):
                og.resolve_source_key(url=url)
        with self.assertRaises(og.PreviewKeyError):
            og.resolve_source_key(KEY, f"{PUB}/{KEY}")

    def test_bucket_config(self):
        self.assertEqual(og.preview_bucket({}), "high-energy-media")
        self.assertEqual(og.preview_bucket({"R2_BUCKET": "modal"}), "high-energy-media", "animation bucket is not reused")
        self.assertEqual(og.preview_bucket({"OG_PREVIEW_BUCKET": "other"}), "other")
        with self.assertRaises(RuntimeError):
            og.preview_bucket({"OG_PREVIEW_BUCKET": "high-energy-private"})


def _sample(path):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=720x960:rate=24",
                    "-f", "lavfi", "-i", "sine=frequency=440", "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-shortest", str(path)], check=True)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg required")
class MakePreviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        p = Path(cls.tmp) / "sample.mp4"
        _sample(p)
        cls.sample = p.read_bytes()

    def _probe(self, data, entries):
        p = Path(self.tmp) / "probe.mp4"
        p.write_bytes(data)
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", entries, "-of", "compact", str(p)],
                             capture_output=True, text=True, check=True).stdout
        return out

    def test_creates_preview_beside_source_only(self):
        s3 = FakeS3({("high-energy-media", KEY): self.sample})
        with tempfile.TemporaryDirectory() as w:
            res = og.make_og_preview(KEY, s3=s3, bucket="high-energy-media", public_base=PUB, workdir=w)
        self.assertEqual(res["status"], "created")
        out_key = f"u/{U}/1797605731081-o6igiwdk-og.mp4"
        self.assertEqual(res["preview_key"], out_key)
        self.assertEqual([p[1] for p in s3.puts], [out_key])
        self.assertEqual(s3.puts[0][0], "high-energy-media")
        self.assertEqual(s3.puts[0][2]["ContentType"], "video/mp4")
        self.assertIn("immutable", s3.puts[0][2]["CacheControl"])
        self.assertEqual(s3.deletes, [])
        self.assertEqual(s3.objects[("high-energy-media", KEY)], self.sample, "original untouched")
        data = s3.objects[("high-energy-media", out_key)]
        info = self._probe(data, "stream=codec_type,codec_name,profile,width,height")
        self.assertIn("width=480", info)
        self.assertIn("height=640", info)
        self.assertIn("profile=Main", info)
        self.assertNotIn("codec_type=audio", info, "audio stripped")
        # fast-start: moov before mdat
        self.assertLess(data.find(b"moov"), data.find(b"mdat"))
        Path("/workspace/og-preview-modal/samples/local-test-og.mp4").write_bytes(data)

    def test_idempotent_when_preview_exists(self):
        out_key = f"u/{U}/1797605731081-o6igiwdk-og.mp4"
        s3 = FakeS3({("high-energy-media", KEY): self.sample, ("high-energy-media", out_key): b"existing"})
        with tempfile.TemporaryDirectory() as w:
            res = og.make_og_preview(KEY, s3=s3, workdir=w)
        self.assertEqual(res["status"], "exists")
        self.assertEqual(s3.puts, [])
        self.assertEqual(s3.objects[("high-energy-media", out_key)], b"existing")

    def test_missing_source(self):
        s3 = FakeS3()
        with tempfile.TemporaryDirectory() as w:
            res = og.make_og_preview(KEY, s3=s3, workdir=w)
        self.assertFalse(res["ok"])
        self.assertEqual(res["status"], "source_missing")
        self.assertEqual(s3.puts, [])

    def test_refuses_private_bucket(self):
        with tempfile.TemporaryDirectory() as w:
            with self.assertRaises(RuntimeError):
                og.make_og_preview(KEY, s3=FakeS3(), bucket="high-energy-private", workdir=w)



class AnimationStoreTests(unittest.TestCase):
    U = "1b9fe066-15b8-4239-b19c-ec5830b97ba6"
    E = "552742ab-024b-4184-9423-0a79ceb35ddf"

    def test_keys(self):
        k = og.animation_object_key(self.E, self.U, now_ms=1797605731081, rand="ab12cd34")
        self.assertEqual(k, f"u/{self.U}/1797605731081-ab12cd34-animation-{self.E}.mp4")
        self.assertEqual(og.resolve_source_key(k), k, "passes og-preview key rules")
        k2 = og.animation_object_key("draft-123", None, digest="abcdef0123456789")
        self.assertEqual(k2, "flyers/draft-123/abcdef012345.mp4")
        self.assertEqual(og.resolve_source_key(k2), k2)
        k3 = og.animation_object_key(self.E, "not-a-uuid", digest="abcdef0123456789")
        self.assertTrue(k3.startswith("flyers/"))
        pk = og.preview_key_for(k)
        self.assertEqual(og.full_key_for_preview(pk), k)
        self.assertEqual(og.recipe_key_for_preview(pk), k[:-4] + "-og.json")
        self.assertEqual(og.resolve_preview_key(pk), pk)
        self.assertEqual(og.resolve_preview_key(f"{PUB}/{pk}"), pk)
        for bad in [k, f"u/{self.U}/clip-og.mov", f"events/{self.E}/recap/video/x-og.mp4", "https://example.com/x-og.mp4", ""]:
            with self.assertRaises(og.PreviewKeyError, msg=bad):
                og.resolve_preview_key(bad)

    def test_bucket_defaults(self):
        self.assertEqual(og.animation_bucket({"R2_BUCKET": "modal"}), "high-energy-media")
        self.assertEqual(og.animation_bucket({"ANIMATION_BUCKET": "other"}), "other")
        self.assertEqual(og.master_bucket({"R2_BUCKET": "modal"}), "modal")
        with self.assertRaises(RuntimeError):
            og.animation_bucket({"ANIMATION_BUCKET": "high-energy-private"})
        with self.assertRaises(RuntimeError):
            og.master_bucket({"R2_BUCKET": "high-energy-private"})


class Body:
    def __init__(self, data):
        self.data = data

    def read(self):
        return self.data


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg required")
class AnimationPreviewFirstTests(unittest.TestCase):
    U = "1b9fe066-15b8-4239-b19c-ec5830b97ba6"
    E = "552742ab-024b-4184-9423-0a79ceb35ddf"

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.src = Path(cls.tmp) / "anim.mp4"
        _sample(cls.src)

    def _store(self, s3, user_id=U, **kw):
        with tempfile.TemporaryDirectory() as w:
            return og.store_animation_preview(
                self.src, event_id=self.E, user_id=user_id, s3=s3, bucket="high-energy-media",
                master="modal", workdir=w, recipe={"stage_used": "ai_video", "motion_prompt": "slow zoom"}, **kw)

    def test_animate_stores_only_preview_and_recipe(self):
        s3 = FakeS3()
        res = self._store(s3)
        pk = res["preview_key"]
        self.assertEqual(res["bucket"], "high-energy-media")
        self.assertEqual(res["preview_status"], "created")
        self.assertEqual(pk, res["key"][:-4] + "-og.mp4")
        self.assertEqual(res["preview_url"], PUB + "/" + pk)
        media = sorted(k for b, k in s3.objects if b == "high-energy-media")
        self.assertEqual(media, sorted([pk, pk[:-len("-og.mp4")] + "-og.json"]))
        self.assertNotIn(("high-energy-media", res["key"]), s3.objects, "full size waits for approval")
        masters = [k for b, k in s3.objects if b == "modal"]
        self.assertEqual(len(masters), 1)
        self.assertTrue(masters[0].startswith("animation-masters/"))
        self.assertEqual(s3.objects[("modal", masters[0])], self.src.read_bytes())
        self.assertEqual(s3.deletes, [])
        data = s3.objects[("high-energy-media", pk)]
        self.assertLess(data.find(b"moov"), data.find(b"mdat"))
        import json
        rec = json.loads(s3.objects[("high-energy-media", pk[:-len("-og.mp4")] + "-og.json")])
        self.assertEqual(rec["motion_prompt"], "slow zoom")
        self.assertEqual(rec["full_key"], res["key"])
        probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                "stream=width,height,profile,codec_name", "-of", "compact", "-"],
                               input=data, capture_output=True)
        out = probe.stdout.decode()
        self.assertIn("width=480", out)
        self.assertIn("codec_name=h264", out)
        self.assertIn("Main", out)
        audio = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index",
                                "-of", "compact", "-"], input=data, capture_output=True).stdout.decode().strip()
        self.assertEqual(audio, "", "preview is silent")

    def test_approve_writes_full_beside_preview_and_is_idempotent(self):
        s3 = FakeS3()
        res = self._store(s3)
        with tempfile.TemporaryDirectory() as w:
            ap = og.approve_animation(res["preview_url"], s3=s3, bucket="high-energy-media", workdir=w)
        self.assertTrue(ap["ok"])
        self.assertEqual(ap["status"], "created")
        self.assertEqual(ap["source"], "master")
        self.assertEqual(ap["key"], res["key"])
        self.assertEqual(ap["video_url"], PUB + "/" + res["key"])
        self.assertEqual(s3.objects[("high-energy-media", res["key"])], self.src.read_bytes(), "full size matches the render")
        self.assertIn(("high-energy-media", res["preview_key"]), s3.objects)
        puts = len(s3.puts)
        with tempfile.TemporaryDirectory() as w:
            again = og.approve_animation(res["preview_key"], s3=s3, bucket="high-energy-media", workdir=w)
        self.assertEqual(again["status"], "exists")
        self.assertEqual(len(s3.puts), puts)
        self.assertEqual(s3.deletes, [])

    def test_approve_rerenders_from_stored_script_when_master_missing(self):
        s3 = FakeS3()
        res = self._store(s3)
        for k in [k for b, k in s3.objects if b == "modal"]:
            del s3.objects[("modal", k)]
        rk = res["preview_key"][:-len("-og.mp4")] + "-og.json"
        import json
        rec = json.loads(s3.objects[("high-energy-media", rk)])
        rec.update({"stage_used": "python_agent", "script": "print(1)", "flyer_url": "https://example.com/f.jpg"})
        s3.objects[("high-energy-media", rk)] = json.dumps(rec).encode()
        calls = []

        def rerender(recipe, out_path):
            calls.append(recipe["script"])
            Path(out_path).write_bytes(self.src.read_bytes())

        with tempfile.TemporaryDirectory() as w:
            ap = og.approve_animation(res["preview_key"], s3=s3, bucket="high-energy-media", workdir=w, rerender=rerender)
        self.assertEqual(calls, ["print(1)"])
        self.assertEqual(ap["source"], "rerender")
        self.assertEqual(ap["status"], "created")

    def test_approve_without_master_keeps_preview(self):
        s3 = FakeS3()
        res = self._store(s3)
        for k in [k for b, k in s3.objects if b == "modal"]:
            del s3.objects[("modal", k)]
        with tempfile.TemporaryDirectory() as w:
            ap = og.approve_animation(res["preview_key"], s3=s3, bucket="high-energy-media", workdir=w)
        self.assertFalse(ap["ok"])
        self.assertEqual(ap["status"], "master_missing")
        self.assertIn(("high-energy-media", res["preview_key"]), s3.objects)
        self.assertNotIn(("high-energy-media", res["key"]), s3.objects)

    def test_never_overwrites_existing_preview(self):
        s3 = FakeS3()
        res = self._store(s3, user_id=None)
        s3.objects[("high-energy-media", res["preview_key"])] = b"keep-me"
        res2 = self._store(s3, user_id=None)
        self.assertEqual(res2["preview_key"], res["preview_key"])
        self.assertEqual(res2["preview_status"], "exists")
        self.assertEqual(s3.objects[("high-energy-media", res["preview_key"])], b"keep-me")


if __name__ == "__main__":
    unittest.main()
