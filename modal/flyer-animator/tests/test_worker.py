"""Offline unit tests for hee-animate-worker."""

from __future__ import annotations

import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import generate_and_render as gar
import r2_upload

FENCE = chr(96) * 3


def _make_poster_img(path: Path) -> None:
    y, x = np.mgrid[0:450, 0:360].astype(np.float32)
    r = np.clip((x / 360.0) * 180 + 40 * np.sin(y / 25.0), 0, 255)
    g = np.clip((y / 450.0) * 160 + 30 * np.cos(x / 30.0), 0, 255)
    b = np.clip(120 + 60 * np.sin((x + y) / 40.0), 0, 255)
    arr = np.stack([r, g, b], axis=-1).astype(np.uint8)
    Image.fromarray(arr).save(path)


class TestCodeExtraction(unittest.TestCase):
    def test_extract_fenced_python(self):
        resp = f"Here is the script:\n{FENCE}python\nimport math\nprint(math.pi)\n{FENCE}\nDone."
        self.assertEqual(gar.extract_python_code(resp), "import math\nprint(math.pi)\n")

    def test_extract_largest_block(self):
        resp = f"{FENCE}python\nx = 1\n{FENCE}\n{FENCE}python\nimport math\ny = 2\nprint(y)\n{FENCE}"
        self.assertIn("y = 2", gar.extract_python_code(resp))

    def test_extract_generic_fence(self):
        resp = f"{FENCE}\nimport numpy as np\nprint(np.zeros(2))\n{FENCE}"
        self.assertIn("import numpy as np", gar.extract_python_code(resp))

    def test_extract_raw_code(self):
        resp = "import math\nprint(123)"
        self.assertEqual(gar.extract_python_code(resp), "import math\nprint(123)\n")

    def test_extract_empty_raises(self):
        with self.assertRaises(ValueError):
            gar.extract_python_code("   ")


class TestStaticSafety(unittest.TestCase):
    def test_safe_script_passes(self):
        safe_code = (
            '"""\n'
            "Bespoke flyer animator.\n"
            "- Localized speaker cone pump\n"
            "- Luminance-masked title sheen\n"
            '"""\n'
            "import argparse\n"
            "import math\n"
            "import subprocess\n"
            "import numpy as np\n"
            "from PIL import Image\n\n"
            "def render(src, out):\n"
            '    cmd = ["ffmpeg", "-y", "-i", src, out]\n'
            "    subprocess.Popen(cmd, stdin=subprocess.PIPE)\n"
        )
        self.assertEqual(gar.check_script_safety(safe_code), [])
        self.assertEqual(
            gar.extract_effects_summary(safe_code),
            ["Localized speaker cone pump", "Luminance-masked title sheen"],
        )

    def test_forbidden_network_imports_rejected(self):
        for bad in (
            "import requests",
            "import urllib.request",
            "import socket",
            "from http.client import HTTPConnection",
        ):
            violations = gar.check_script_safety(bad + "\n")
            self.assertTrue(violations, f"Expected violation for: {bad}")

    def test_forbidden_destructive_calls_rejected(self):
        cases = [
            "import shutil\nshutil.rmtree('/tmp/x')\n",
            "import os\nos.system('ls')\n",
            "eval('1+1')\n",
            "exec('x=1')\n",
            "import subprocess\nsubprocess.run(['rm', '-rf', '/tmp/x'])\n",
            "import subprocess\nsubprocess.Popen(['ffmpeg'], shell=True)\n",
        ]
        for code in cases:
            violations = gar.check_script_safety(code)
            self.assertTrue(violations, f"Expected violation for: {code!r}")

    def test_syntax_error_caught(self):
        violations = gar.check_script_safety("def broken(:\n  pass\n")
        self.assertTrue(any("SyntaxError" in v for v in violations))


class TestEnvScrubbing(unittest.TestCase):
    def test_secrets_stripped_from_child_env(self):
        fake_env = {
            "PATH": "/usr/bin:/bin",
            "HOME": "/tmp",
            "XAI_API_KEY": "xai-super-secret-value",
            "R2_SECRET_ACCESS_KEY": "r2-secret",
            "ANIMATOR_WEBHOOK_SECRET": "hook-secret",
            "AWS_SECRET_ACCESS_KEY": "aws-secret",
        }
        clean = gar.build_scrubbed_env("/tmp/in.jpg", "/tmp/out.mp4", base_env=fake_env)
        self.assertNotIn("XAI_API_KEY", clean)
        self.assertNotIn("R2_SECRET_ACCESS_KEY", clean)
        self.assertNotIn("ANIMATOR_WEBHOOK_SECRET", clean)
        self.assertNotIn("AWS_SECRET_ACCESS_KEY", clean)
        self.assertEqual(clean["SRC_PATH"], "/tmp/in.jpg")
        self.assertEqual(clean["OUT_PATH"], "/tmp/out.mp4")

    def test_subprocess_cannot_read_xai_api_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            script = tmp_path / "check_env.py"
            out_marker = tmp_path / "out.txt"
            script.write_text(
                "import os\n"
                "assert 'XAI_API_KEY' not in os.environ, 'XAI_API_KEY leaked!'\n"
                "print('CLEAN_ENV_OK')\n",
                encoding="utf-8",
            )
            old = os.environ.get("XAI_API_KEY")
            os.environ["XAI_API_KEY"] = "dummy-test-key-must-not-leak"
            try:
                ok, stdout, _ = gar.run_generated_script(script, tmp_path / "in.jpg", out_marker)
            finally:
                if old is None:
                    os.environ.pop("XAI_API_KEY", None)
                else:
                    os.environ["XAI_API_KEY"] = old
            self.assertTrue(ok, stdout)
            self.assertIn("CLEAN_ENV_OK", stdout)


class TestRetryAndValidation(unittest.TestCase):
    def _make_working_script(self, static: bool = False, tag: str = "v1") -> str:
        motion_expr = "0" if static else "int(40 * math.sin(2 * math.pi * t))"
        return (
            f'"""\nTest animation script ({tag}).\n- Moving color bar ({tag})\n"""\n'
            "import argparse\n"
            "import math\n"
            "import subprocess\n"
            "from pathlib import Path\n"
            "import numpy as np\n"
            "from PIL import Image\n\n"
            "def render_one(base, t):\n"
            "    frame = base.copy()\n"
            f"    shift = {motion_expr}\n"
            "    y0 = 180 + shift\n"
            "    frame[y0:y0+60, 40:320, 0] = 255\n"
            "    frame[y0:y0+60, 40:320, 1] = 200\n"
            "    frame[y0:y0+60, 40:320, 2] = 40\n"
            "    return frame\n\n"
            "def main():\n"
            "    p = argparse.ArgumentParser()\n"
            "    p.add_argument('--src', required=True)\n"
            "    p.add_argument('--out', required=True)\n"
            "    p.add_argument('--preview-frames', default=None)\n"
            "    args = p.parse_args()\n"
            "    w, h = 360, 450\n"
            "    base = np.asarray(Image.open(args.src).convert('RGB').resize((w, h)), dtype=np.uint8)\n"
            "    if args.preview_frames:\n"
            "        out_dir = Path(args.preview_frames)\n"
            "        out_dir.mkdir(parents=True, exist_ok=True)\n"
            "        for idx, t in enumerate([0.0833, 0.2833, 0.5500, 0.8000]):\n"
            "            Image.fromarray(render_one(base, t)).save(out_dir / f'preview_{idx}.jpg', quality=90)\n"
            "        return\n"
            "    cmd = [\n"
            "        'ffmpeg', '-y', '-f', 'rawvideo', '-vcodec', 'rawvideo',\n"
            "        '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', '30', '-i', '-',\n"
            "        '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',\n"
            "        '-preset', 'ultrafast', '-movflags', '+faststart', args.out,\n"
            "    ]\n"
            "    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)\n"
            "    for f in range(180):\n"
            "        proc.stdin.write(render_one(base, f / 180.0).tobytes())\n"
            "    proc.stdin.close()\n"
            "    proc.stderr.read()\n"
            "    assert proc.wait() == 0\n\n"
            "if __name__ == '__main__':\n"
            "    main()\n"
        )

    def test_retry_loop_recovers_and_aggregates_cost(self):
        calls = []
        working_code = self._make_working_script(static=False, tag="v1")

        def fake_chat(messages, model="grok-4.3"):
            calls.append(len(messages))
            if len(calls) == 1:
                return {
                    "choices": [{"message": {"content": f"{FENCE}python\nraise RuntimeError('boom on attempt 1')\n{FENCE}"}}],
                    "usage": {
                        "prompt_tokens": 1000,
                        "completion_tokens": 200,
                        "cost_in_usd_ticks": 50_000_000,
                    },
                }
            self.assertIn("boom on attempt 1", messages[-1]["content"])
            return {
                "choices": [{"message": {"content": f"{FENCE}python\n{working_code}\n{FENCE}"}}],
                "usage": {
                    "prompt_tokens": 1500,
                    "completion_tokens": 600,
                    "cost_in_usd_ticks": 120_000_000,
                },
            }

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            out_mp4 = tmp_path / "out.mp4"
            saved_py = tmp_path / "saved.py"
            _make_poster_img(src_img)

            res = gar.generate_and_render(
                src=str(src_img),
                out=str(out_mp4),
                max_retries=2,
                save_script=str(saved_py),
                visual_review=False,
                chat_fn=fake_chat,
            )

            self.assertTrue(res["ok"])
            self.assertFalse(res["visual_review_used"])
            self.assertEqual(res["attempts"], 2)
            self.assertEqual(res["tokens"]["prompt_tokens"], 2500)
            self.assertEqual(res["tokens"]["completion_tokens"], 800)
            self.assertEqual(res["cost_in_usd_ticks"], 170_000_000)
            self.assertAlmostEqual(res["cost_usd"], 0.017, places=5)
            self.assertTrue(res["validation"]["faststart"])
            self.assertEqual(res["validation"]["codec"], "h264")
            self.assertEqual(res["validation"]["pix_fmt"], "yuv420p")
            self.assertTrue(saved_py.is_file())

    def test_static_video_fails_validation(self):
        static_code = self._make_working_script(static=True)
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            out_mp4 = tmp_path / "static.mp4"
            script = tmp_path / "static.py"
            _make_poster_img(src_img)
            script.write_text(static_code, encoding="utf-8")

            ok, msg, _ = gar.run_generated_script(script, src_img, out_mp4)
            self.assertTrue(ok, msg)
            with self.assertRaises(ValueError) as ctx:
                gar.validate_mp4(out_mp4, min_size_bytes=1000)
            self.assertIn("static", str(ctx.exception).lower())

    def test_visual_review_pass1_to_pass2_upgrades_and_aggregates_cost(self):
        v1_code = self._make_working_script(static=False, tag="v1")
        v2_code = self._make_working_script(static=False, tag="v2")
        seen_image_counts = []

        def fake_chat(messages, model="grok-4.3"):
            user_content = messages[1]["content"]
            img_count = sum(1 for item in user_content if isinstance(item, dict) and item.get("type") == "image_url")
            seen_image_counts.append(img_count)
            if len(seen_image_counts) == 1:
                return {
                    "choices": [{"message": {"content": f"{FENCE}python\n{v1_code}\n{FENCE}"}}],
                    "usage": {
                        "prompt_tokens": 3000,
                        "completion_tokens": 1200,
                        "cost_in_usd_ticks": 100_000_000,
                    },
                }
            return {
                "choices": [{"message": {"content": f"{FENCE}python\n{v2_code}\n{FENCE}"}}],
                "usage": {
                    "prompt_tokens": 5000,
                    "completion_tokens": 1500,
                    "cost_in_usd_ticks": 145_000_000,
                },
            }

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            out_mp4 = tmp_path / "out_v2.mp4"
            saved_v1 = tmp_path / "v1.py"
            saved_v2 = tmp_path / "v2.py"
            contact_jpg = tmp_path / "contact.jpg"
            _make_poster_img(src_img)

            res = gar.generate_and_render(
                src=str(src_img),
                out=str(out_mp4),
                max_retries=1,
                save_script=str(saved_v2),
                save_v1_script=str(saved_v1),
                save_contact_sheet=str(contact_jpg),
                visual_review=True,
                chat_fn=fake_chat,
            )

            self.assertTrue(res["ok"])
            self.assertTrue(res["visual_review_used"])
            self.assertFalse(res["fallback_to_v1"])
            # Pass 1 sends clean + grid (2 images); Pass 2 sends clean + grid + contact sheet (3 images)
            self.assertEqual(seen_image_counts, [2, 3])
            self.assertEqual(res["pass1"]["cost_in_usd_ticks"], 100_000_000)
            self.assertEqual(res["pass2"]["cost_in_usd_ticks"], 145_000_000)
            self.assertEqual(res["cost_in_usd_ticks"], 245_000_000)
            self.assertAlmostEqual(res["cost_usd"], 0.0245, places=5)
            self.assertEqual(res["tokens"]["prompt_tokens"], 8000)
            self.assertEqual(res["tokens"]["completion_tokens"], 2700)
            self.assertIn("Moving color bar (v2)", res["effects_summary"])
            self.assertTrue(saved_v1.is_file())
            self.assertTrue(saved_v2.is_file())
            self.assertTrue(contact_jpg.is_file())


class TestCoordinateGridAndContactSheet(unittest.TestCase):
    def test_make_coordinate_grid_image(self):
        with tempfile.TemporaryDirectory() as tmp:
            src_img = Path(tmp) / "flyer.jpg"
            _make_poster_img(src_img)
            grid_bytes = gar.make_coordinate_grid_image(src_img, target_w=1080, target_h=1350)
            self.assertGreater(len(grid_bytes), 10_000)
            with Image.open(io.BytesIO(grid_bytes)) as im:
                self.assertEqual(im.size, (1080, 1350))
                grid_arr = np.asarray(im, dtype=np.float32)
            with Image.open(src_img) as raw:
                plain_arr = np.asarray(gar.cover_crop_image(raw, 1080, 1350), dtype=np.float32)
            # Gridlines & labels must noticeably differ from the plain cover-crop
            self.assertGreater(float(np.mean(np.abs(grid_arr - plain_arr))), 1.0)

    def test_build_contact_sheet(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            frames = []
            for i in range(4):
                p = tmp_path / f"preview_{i}.jpg"
                _make_poster_img(p)
                frames.append(p)
            sheet_bytes = gar.build_contact_sheet(frames, quad_w=270, quad_h=338)
            with Image.open(io.BytesIO(sheet_bytes)) as im:
                self.assertEqual(im.size, (270 * 2 + 6, 338 * 2 + 6))
            with self.assertRaises(ValueError):
                gar.build_contact_sheet(frames[:3])


class TestR2UploadHelper(unittest.TestCase):
    def test_upload_mp4_with_mock_client(self):
        captured = {}

        class DummyS3:
            def put_object(self, **kwargs):
                captured.update(kwargs)
                captured["body_len"] = len(kwargs["Body"].read())

        with tempfile.TemporaryDirectory() as tmp:
            mp4 = Path(tmp) / "clip.mp4"
            mp4.write_bytes(b"fake-mp4-bytes-12345")
            res = r2_upload.upload_mp4(
                mp4,
                event_id="afro dancehall 01!",
                bucket="high-energy-media",
                public_base_url="https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/",
                s3_client=DummyS3(),
            )
            self.assertEqual(captured["Bucket"], "high-energy-media")
            self.assertEqual(captured["ContentType"], "video/mp4")
            self.assertEqual(captured["CacheControl"], "public, max-age=31536000, immutable")
            self.assertEqual(captured["body_len"], 20)
            self.assertTrue(res["key"].startswith("flyers/afro-dancehall-01/"))
            self.assertTrue(res["video_url"].startswith("https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/flyers/"))


class TestStage1AIVideo(unittest.TestCase):
    def _make_mp4(self, src_img: Path, out_mp4: Path, *, static: bool) -> None:
        helper = TestRetryAndValidation()
        code = helper._make_working_script(static=static, tag="s1")
        script = out_mp4.parent / ("static.py" if static else "moving.py")
        script.write_text(code, encoding="utf-8")
        ok, msg, _ = gar.run_generated_script(script, src_img, out_mp4)
        self.assertTrue(ok, msg)

    def test_verify_ai_video_detects_frozen_without_vision_call(self):
        import ai_video

        vision_called = []

        def fake_chat(*args, **kwargs):
            vision_called.append(True)
            raise AssertionError("Vision should not be called on a frozen video")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            mp4 = tmp_path / "frozen.mp4"
            _make_poster_img(src_img)
            self._make_mp4(src_img, mp4, static=True)

            verdict = ai_video.verify_ai_video(src_img, mp4, chat_fn=fake_chat)
            self.assertFalse(verdict["pass"])
            self.assertEqual(verdict["reason"], "frozen")
            self.assertEqual(vision_called, [])

    def test_verify_ai_video_rejects_warped_text(self):
        import ai_video

        def fake_chat(messages, model="grok-4.3"):
            return {
                "choices": [{"message": {"content": '{"pass": false, "text_intact": false, "motion_good": true, "issues": ["Venue address garbled"]}'}}],
                "usage": {"prompt_tokens": 2000, "completion_tokens": 40, "cost_in_usd_ticks": 30_000_000},
            }

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            mp4 = tmp_path / "moving.mp4"
            _make_poster_img(src_img)
            self._make_mp4(src_img, mp4, static=False)

            verdict = ai_video.verify_ai_video(src_img, mp4, chat_fn=fake_chat)
            self.assertFalse(verdict["pass"])
            self.assertEqual(verdict["reason"], "text_warped")
            self.assertFalse(verdict["text_intact"])
            self.assertIn("Venue address garbled", verdict["issues"])

    def test_run_stage1_ai_video_passes_end_to_end(self):
        import ai_video

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            raw_mp4 = tmp_path / "raw_src.mp4"
            out_mp4 = tmp_path / "stage1_out.mp4"
            _make_poster_img(src_img)
            self._make_mp4(src_img, raw_mp4, static=False)

            chat_calls = []

            def fake_chat(messages, model="grok-4.3"):
                chat_calls.append(len(messages))
                if len(chat_calls) == 1:
                    return {
                        "choices": [{"message": {"content": "Subtle breathing and drifting smoke, all text locked."}}],
                        "usage": {"prompt_tokens": 1200, "completion_tokens": 40, "cost_in_usd_ticks": 20_000_000},
                    }
                return {
                    "choices": [{"message": {"content": '{"pass": true, "text_intact": true, "motion_good": true, "issues": []}'}}],
                    "usage": {"prompt_tokens": 2400, "completion_tokens": 30, "cost_in_usd_ticks": 40_000_000},
                }

            def fake_submit(data_uri, prompt, **kwargs):
                self.assertTrue(data_uri.startswith("data:image/"))
                return "req-test-123"

            def fake_poll(req_id, **kwargs):
                self.assertEqual(req_id, "req-test-123")
                return {
                    "status": "done",
                    "video": {"url": "https://example.invalid/vid.mp4", "duration": 6},
                    "usage": {"cost_in_usd_ticks": 4_200_000_000},
                }

            def fake_download(url, dest):
                dest.write_bytes(raw_mp4.read_bytes())
                return dest

            res = ai_video.run_stage1_ai_video(
                src_img,
                out_mp4,
                chat_fn=fake_chat,
                submit_fn=fake_submit,
                poll_fn=fake_poll,
                download_fn=fake_download,
            )
            self.assertTrue(res["pass"])
            self.assertEqual(res["reason"], "ok")
            self.assertTrue(out_mp4.is_file())
            self.assertAlmostEqual(res["video_cost_usd"], 0.42, places=4)
            self.assertAlmostEqual(res["vision_cost_usd"], 0.006, places=4)
            self.assertAlmostEqual(res["cost_usd"], 0.426, places=4)


class TestStage2AgentRenderer(unittest.TestCase):
    def test_stage2_tool_loop_safety_scrubbing_and_finish(self):
        import json as _json
        import agent_renderer

        helper = TestRetryAndValidation()
        render_code = helper._make_working_script(static=False, tag="agent")
        inspect_code = (
            "import os\n"
            "from PIL import Image\n"
            "assert 'XAI_API_KEY' not in os.environ, 'XAI_API_KEY leaked!'\n"
            "Image.open('source_flyer.jpg').save('debug_overlay.jpg')\n"
            "print('MEASURED_OK')\n"
        )

        turn_num = 0
        seen_image_turns = 0

        def fake_chat_tools(messages, tools=None, model="grok-4.3"):
            nonlocal turn_num, seen_image_turns
            turn_num += 1
            for m in messages:
                if m.get("role") == "user" and isinstance(m.get("content"), list):
                    if any("debug_overlay.jpg" in str(p.get("text", "")) for p in m["content"] if isinstance(p, dict)):
                        seen_image_turns += 1

            if turn_num == 1:
                # First try an unsafe import AND a safe inspect script in one turn
                return {
                    "choices": [{
                        "message": {
                            "content": "Measuring flyer pixels.",
                            "tool_calls": [
                                {
                                    "id": "tc_bad",
                                    "type": "function",
                                    "function": {
                                        "name": "run_python",
                                        "arguments": _json.dumps({"filename": "bad.py", "code": "import requests\n"}),
                                    },
                                },
                                {
                                    "id": "tc_inspect",
                                    "type": "function",
                                    "function": {
                                        "name": "run_python",
                                        "arguments": _json.dumps({"filename": "inspect_flyer.py", "code": inspect_code}),
                                    },
                                },
                            ],
                        }
                    }],
                    "usage": {"prompt_tokens": 2000, "completion_tokens": 300, "cost_in_usd_ticks": 60_000_000},
                }
            if turn_num == 2:
                return {
                    "choices": [{
                        "message": {
                            "content": "Inspecting debug overlay.",
                            "tool_calls": [
                                {
                                    "id": "tc_view",
                                    "type": "function",
                                    "function": {
                                        "name": "inspect_image",
                                        "arguments": _json.dumps({"path": "debug_overlay.jpg"}),
                                    },
                                }
                            ],
                        }
                    }],
                    "usage": {"prompt_tokens": 2500, "completion_tokens": 100, "cost_in_usd_ticks": 50_000_000},
                }
            if turn_num == 3:
                return {
                    "choices": [{
                        "message": {
                            "content": "Rendering MP4.",
                            "tool_calls": [
                                {
                                    "id": "tc_render",
                                    "type": "function",
                                    "function": {
                                        "name": "run_python",
                                        "arguments": _json.dumps({
                                            "filename": "render.py",
                                            "code": render_code,
                                            "args": ["--src", "source_flyer.jpg", "--out", "output.mp4"],
                                        }),
                                    },
                                }
                            ],
                        }
                    }],
                    "usage": {"prompt_tokens": 4000, "completion_tokens": 500, "cost_in_usd_ticks": 90_000_000},
                }
            return {
                "choices": [{
                    "message": {
                        "content": "Finishing.",
                        "tool_calls": [
                            {
                                "id": "tc_fin",
                                "type": "function",
                                "function": {
                                    "name": "finish_render",
                                    "arguments": _json.dumps({"mp4_path": "output.mp4", "summary": "Pixel-verified render"}),
                                },
                            }
                        ],
                    }
                }],
                "usage": {"prompt_tokens": 4500, "completion_tokens": 80, "cost_in_usd_ticks": 40_000_000},
            }

        old_key = os.environ.get("XAI_API_KEY")
        os.environ["XAI_API_KEY"] = "secret-must-never-reach-agent-subprocess"
        try:
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = Path(tmp)
                src_img = tmp_path / "flyer.jpg"
                out_mp4 = tmp_path / "agent_out.mp4"
                saved_py = tmp_path / "saved_render.py"
                saved_ov = tmp_path / "saved_overlay.jpg"
                _make_poster_img(src_img)

                res = agent_renderer.run_stage2_agent_renderer(
                    src_img,
                    out_mp4,
                    max_turns=6,
                    save_script=str(saved_py),
                    save_debug_overlay=str(saved_ov),
                    chat_fn=fake_chat_tools,
                )
                self.assertTrue(res["ok"])
                self.assertEqual(res["turns"], 4)
                self.assertGreaterEqual(seen_image_turns, 1)
                self.assertEqual(res["cost_in_usd_ticks"], 240_000_000)
                self.assertAlmostEqual(res["cost_usd"], 0.024, places=5)
                self.assertTrue(out_mp4.is_file())
                self.assertTrue(saved_py.is_file())
                self.assertTrue(saved_ov.is_file())
                # Verify unsafe tool call was blocked
                bad_calls = [c for c in res["tool_calls"] if c.get("filename") == "bad.py"]
                self.assertEqual(len(bad_calls), 1)
                self.assertFalse(bad_calls[0]["ok"])
                self.assertEqual(bad_calls[0]["reason"], "safety")
        finally:
            if old_key is None:
                os.environ.pop("XAI_API_KEY", None)
            else:
                os.environ["XAI_API_KEY"] = old_key


class TestAutoPipelineRouting(unittest.TestCase):
    def test_auto_mode_uses_stage1_when_it_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            out_mp4 = tmp_path / "final.mp4"
            _make_poster_img(src_img)

            s2_called = []

            def fake_s1(src, out, **kwargs):
                out.write_bytes(b"stage1-mp4-data")
                return {"stage": "ai_video", "pass": True, "reason": "ok", "cost_usd": 0.42}

            def fake_s2(*args, **kwargs):
                s2_called.append(True)
                raise AssertionError("Stage 2 must not run when Stage 1 passes")

            res = gar.animate_flyer(str(src_img), str(out_mp4), mode="auto", stage1_fn=fake_s1, stage2_fn=fake_s2)
            self.assertTrue(res["ok"])
            self.assertEqual(res["stage_used"], "ai_video")
            self.assertEqual(s2_called, [])
            self.assertAlmostEqual(res["total_cost_usd"], 0.42, places=4)
            self.assertEqual(out_mp4.read_bytes(), b"stage1-mp4-data")

    def test_auto_mode_falls_back_to_stage2_when_stage1_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src_img = tmp_path / "flyer.jpg"
            out_mp4 = tmp_path / "final.mp4"
            _make_poster_img(src_img)

            def fake_s1(src, out, **kwargs):
                return {"stage": "ai_video", "pass": False, "reason": "frozen", "cost_usd": 0.42}

            def fake_s2(src, out, **kwargs):
                out.write_bytes(b"stage2-mp4-data")
                return {"stage": "python_agent", "ok": True, "cost_usd": 0.05}

            res = gar.animate_flyer(str(src_img), str(out_mp4), mode="auto", stage1_fn=fake_s1, stage2_fn=fake_s2)
            self.assertTrue(res["ok"])
            self.assertEqual(res["stage_used"], "python_agent")
            self.assertAlmostEqual(res["total_cost_usd"], 0.47, places=4)
            self.assertEqual(out_mp4.read_bytes(), b"stage2-mp4-data")


if __name__ == "__main__":
    unittest.main()
