"""Offline unit tests for Idea -> Flyer -> 1-Tap Animate, animation tiers, and gate calibration."""

from __future__ import annotations

import base64
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import agent_renderer
import ai_video
import generate_and_render as gar
import idea_to_flyer as itf


def _fake_jpeg_b64(color: tuple[int, int, int] = (180, 40, 30)) -> str:
    img = Image.new("RGB", (360, 480), color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _sample_event() -> dict:
    return {
        "title": "AFRO Plus Dancehall",
        "date": "Thursday, January 7, 2027",
        "time": "9PM-2AM",
        "venue": "The Office Ultra Lounge",
        "address": "20143 Livernois, Detroit",
        "lineup": ["DJ Benga", "DJ Stiflah", "High Energy Sound"],
        "admission": "FREE ENTRY WITH RSVP",
        "genres": "Afrobeats, Dancehall",
        "season": "Winter",
        "audience": "Stylish Detroit nightlife crowd",
    }


class TestAnimationTiersAndCalibration(unittest.TestCase):
    def test_animation_tiers_default_pro_ai_and_first_two_hidden(self):
        self.assertEqual(ai_video.DEFAULT_ONE_TAP_TIER, "pro_ai")
        self.assertEqual(set(ai_video.ANIMATION_TIERS.keys()), {"effects_only", "standard_ai", "pro_ai"})

        effects = ai_video.resolve_animation_tier("effects_only")
        standard = ai_video.resolve_animation_tier("standard_ai")
        pro = ai_video.resolve_animation_tier()

        self.assertFalse(effects["user_visible"])
        self.assertFalse(effects["enabled_for_default"])
        self.assertEqual(effects["mode"], "agent-only")

        self.assertFalse(standard["user_visible"])
        self.assertFalse(standard["enabled_for_default"])
        self.assertEqual(standard["video_model"], "grok-imagine-video-1.5-lite")

        self.assertTrue(pro["user_visible"])
        self.assertTrue(pro["enabled_for_default"])
        self.assertEqual(pro["video_model"], "grok-imagine-video")
        self.assertEqual(pro["resolution"], "720p")
        self.assertEqual(pro["duration"], 6)

    def test_unknown_tier_raises(self):
        with self.assertRaises(ValueError):
            ai_video.resolve_animation_tier("ultra_nonexistent")

    def test_motion_hooks_injected_into_stage1_prompt(self):
        captured: dict = {}

        def fake_chat(messages, model="grok-4.3"):
            captured["messages"] = messages
            return {
                "choices": [{"message": {"content": "Gentle smoke drift and amber eye glow; text stays locked."}}],
                "usage": {"cost_in_usd_ticks": 15_000_000},
            }

        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "flyer.jpg"
            Image.new("RGB", (300, 400), (20, 20, 20)).save(p)
            prompt_text, _ = ai_video.generate_motion_prompt(
                p,
                event_json={"title": "Test"},
                motion_hooks=["drifting warm smoke", "subtle tungsten lamp flicker"],
                chat_fn=fake_chat,
            )
            self.assertIn("smoke", prompt_text.lower())
            user_blocks = captured["messages"][1]["content"]
            text_part = [b["text"] for b in user_blocks if b["type"] == "text"][0]
            self.assertIn("drifting warm smoke", text_part)
            self.assertIn("subtle tungsten lamp flicker", text_part)

    def test_stage2_prompt_enforces_compositing_and_overlay_rules(self):
        prompt = agent_renderer.STAGE2_SYSTEM_PROMPT
        self.assertIn("PIL Image.paste()", prompt)
        self.assertIn("additive blending", prompt)
        self.assertIn("circle outlines", prompt)
        self.assertIn("REQUIRED ON debug_overlay.jpg", prompt)
        self.assertIn("EVERY animated target element", prompt)


class TestIdeaToFlyerPipeline(unittest.TestCase):
    def test_art_direction_and_fact_lock_lines(self):
        ev = _sample_event()
        facts = itf.build_supplied_facts_lines(ev)
        self.assertTrue(any("AFRO Plus Dancehall" in f for f in facts))
        self.assertTrue(any("FREE ENTRY WITH RSVP" in f for f in facts))
        self.assertFalse(any("Winter" in f for f in facts))
        self.assertFalse(any("Afrobeats" in f for f in facts))

    def test_qa_retry_recovers_and_aggregates_exact_costs(self):
        ev = _sample_event()
        chat_calls = {"n": 0}
        img_calls = {"n": 0}
        anim_captured: dict = {}

        def fake_chat(messages, model="grok-4.3"):
            chat_calls["n"] += 1
            if chat_calls["n"] == 1:
                # Art director pass
                payload = {
                    "concept_title": "Detroit Velvet Flash",
                    "visual_medium": "Medium-format 35mm editorial flash photography",
                    "concept_summary": "A stylishly dressed crowd in warm amber and emerald lounge light.",
                    "color_palette": ["deep emerald", "amber gold", "velvet crimson"],
                    "wardrobe_and_social_hook": "Sharp winter tailoring and expressive faces inviting guests to dress up.",
                    "typography_layout": "Editorial masthead title at top with stamped side badges.",
                    "motion_hooks": ["drifting warm incense haze", "subtle brass lamp specular shimmer"],
                    "image_prompt": "35mm editorial flash poster for AFRO Plus Dancehall...",
                }
                return {
                    "choices": [{"message": {"content": json.dumps(payload)}}],
                    "usage": {"cost_in_usd_ticks": 100_000_000},  # $0.01
                }
            elif chat_calls["n"] == 2:
                # QA attempt 1 fails (misspelling)
                qa1 = {
                    "extracted_text": ["AFRO Plus Dancehal", "20143 Livernois, Detroit"],
                    "spelling_pass": False,
                    "missing_details": ["FREE ENTRY WITH RSVP"],
                    "misspellings": ["Dancehal -> Dancehall"],
                    "facts_only_pass": True,
                    "invented_details": [],
                    "taste_pass": True,
                    "ai_look_detected": False,
                    "taste_notes": "Strong editorial look, one typo.",
                    "score": 6,
                    "pass": False,
                    "retry_guidance": "Spell Dancehall with two Ls and include FREE ENTRY WITH RSVP.",
                }
                return {
                    "choices": [{"message": {"content": json.dumps(qa1)}}],
                    "usage": {"cost_in_usd_ticks": 80_000_000},  # $0.008
                }
            else:
                # QA attempt 2 passes
                qa2 = {
                    "extracted_text": [
                        "AFRO Plus Dancehall",
                        "Thursday, January 7, 2027",
                        "9PM-2AM",
                        "The Office Ultra Lounge",
                        "20143 Livernois, Detroit",
                        "DJ Benga, DJ Stiflah, High Energy Sound",
                        "FREE ENTRY WITH RSVP",
                    ],
                    "spelling_pass": True,
                    "missing_details": [],
                    "misspellings": [],
                    "facts_only_pass": True,
                    "invented_details": [],
                    "taste_pass": True,
                    "ai_look_detected": False,
                    "taste_notes": "Authentic editorial nightlife poster with integrated typography.",
                    "title_stylized": True,
                    "genre_fit": True,
                    "unrelated_style": "none",
                    "score": 9,
                    "pass": True,
                    "retry_guidance": "",
                }
                return {
                    "choices": [{"message": {"content": json.dumps(qa2)}}],
                    "usage": {"cost_in_usd_ticks": 90_000_000},  # $0.009
                }

        def fake_image(prompt, **kwargs):
            img_calls["n"] += 1
            if img_calls["n"] == 2:
                assert "Dancehall" in prompt and "CRITICAL CORRECTIONS" in prompt
            return {
                "data": [{"b64_json": _fake_jpeg_b64((30 * img_calls["n"], 50, 90))}],
                "usage": {"cost_in_usd_ticks": 600_000_000},  # $0.06
            }

        def fake_animate(*, src, out, tier, event_json, motion_hooks, model):
            anim_captured["tier"] = tier
            anim_captured["motion_hooks"] = motion_hooks
            Path(out).write_bytes(b"fake-mp4-bytes")
            return {
                "ok": True,
                "stage_used": "ai_video",
                "fallback_triggered": False,
                "cost_usd": 0.43,
                "stage1": {"pass": True, "reason": "ok"},
                "stage2": None,
            }

        with tempfile.TemporaryDirectory() as tmp:
            summary = itf.run_idea_to_flyer_pipeline(
                ev,
                tmp,
                max_image_attempts=3,
                chat_fn=fake_chat,
                image_fn=fake_image,
                animate_fn=fake_animate,
            )
            self.assertTrue(summary["ok"])
            self.assertTrue(summary["qa"]["passed"])
            self.assertEqual(summary["qa"]["selected_attempt"], 2)
            self.assertEqual(summary["qa"]["total_attempts"], 2)
            self.assertEqual(anim_captured["tier"], "pro_ai")
            self.assertEqual(
                anim_captured["motion_hooks"],
                ["drifting warm incense haze", "subtle brass lamp specular shimmer"],
            )
            # Costs: art=0.01, img=0.12 (2x0.06), qa=0.017 (0.008+0.009), anim=0.43 -> total=0.577
            self.assertAlmostEqual(summary["costs_usd"]["art_direction"], 0.01, places=5)
            self.assertAlmostEqual(summary["costs_usd"]["image_generation"], 0.12, places=5)
            self.assertAlmostEqual(summary["costs_usd"]["qa_vision"], 0.017, places=5)
            self.assertAlmostEqual(summary["costs_usd"]["animation"], 0.43, places=5)
            self.assertAlmostEqual(summary["costs_usd"]["total"], 0.577, places=5)
            self.assertTrue(Path(summary["outputs"]["art_direction_json"]).is_file())
            self.assertTrue(Path(summary["outputs"]["static_flyer"]).is_file())
            self.assertTrue(Path(summary["outputs"]["qa_result_json"]).is_file())

    def test_all_attempts_fail_keeps_highest_scoring_candidate_honestly(self):
        ev = _sample_event()
        scores = [5, 8, 6]
        qa_idx = {"i": 0}

        def fake_chat(messages, model="grok-4.3"):
            if messages[0]["content"] == itf.ART_DIRECTOR_SYSTEM_PROMPT:
                return {
                    "choices": [{
                        "message": {
                            "content": json.dumps({
                                "concept_title": "Test",
                                "visual_medium": "35mm",
                                "concept_summary": "Test",
                                "motion_hooks": ["subtle smoke"],
                                "image_prompt": "Test prompt",
                            })
                        }
                    }],
                    "usage": {"cost_in_usd_ticks": 50_000_000},
                }
            sc = scores[qa_idx["i"]]
            qa_idx["i"] += 1
            return {
                "choices": [{
                    "message": {
                        "content": json.dumps({
                            "extracted_text": ["AFRO Plus Dancehall"],
                            "spelling_pass": False,
                            "missing_details": ["9PM-2AM"],
                            "misspellings": [],
                            "facts_only_pass": True,
                            "invented_details": [],
                            "taste_pass": True,
                            "ai_look_detected": False,
                            "taste_notes": f"Score {sc}",
                            "score": sc,
                            "pass": False,
                            "retry_guidance": "Add 9PM-2AM",
                        })
                    }
                }],
                "usage": {"cost_in_usd_ticks": 50_000_000},
            }

        def fake_image(prompt, **kwargs):
            return {
                "data": [{"b64_json": _fake_jpeg_b64()}],
                "usage": {"cost_in_usd_ticks": 600_000_000},
            }

        def fake_animate(*, src, out, tier, event_json, motion_hooks, model):
            Path(out).write_bytes(b"mp4")
            return {"ok": True, "stage_used": "ai_video", "fallback_triggered": False, "cost_usd": 0.42}

        with tempfile.TemporaryDirectory() as tmp:
            summary = itf.run_idea_to_flyer_pipeline(
                ev,
                tmp,
                max_image_attempts=3,
                chat_fn=fake_chat,
                image_fn=fake_image,
                animate_fn=fake_animate,
            )
            self.assertFalse(summary["qa"]["passed"])
            self.assertEqual(summary["qa"]["selected_attempt"], 2)
            self.assertEqual(summary["qa"]["score"], 8)
            self.assertEqual(summary["qa"]["total_attempts"], 3)


class TestGenreAndTitleQA(unittest.TestCase):
    def _qa_with(self, verdict: dict) -> dict:
        def fake_chat(messages, model="grok-4.3"):
            return {"choices": [{"message": {"content": json.dumps(verdict)}}], "usage": {}}

        with tempfile.TemporaryDirectory() as tmp:
            img = Path(tmp) / "f.jpg"
            Image.new("RGB", (300, 400), (200, 80, 20)).save(img)
            qa, _ = itf.qa_flyer_image(img, _sample_event(), {}, chat_fn=fake_chat)
            return qa

    def test_plain_title_fails_even_if_model_says_pass(self):
        qa = self._qa_with({
            "spelling_pass": True, "facts_only_pass": True, "taste_pass": True,
            "title_stylized": False, "genre_fit": True, "unrelated_style": "none",
            "score": 8, "pass": True,
        })
        self.assertFalse(qa["pass"])
        self.assertIn("stylized", qa["retry_guidance"].lower())

    def test_genre_disconnect_and_western_look_fail(self):
        qa = self._qa_with({
            "spelling_pass": True, "facts_only_pass": True, "taste_pass": True,
            "title_stylized": True, "genre_fit": False, "unrelated_style": "western movie poster",
            "score": 7, "pass": True,
        })
        self.assertFalse(qa["pass"])
        prompt = itf.build_retry_image_prompt("base", qa, _sample_event())
        self.assertIn("western movie poster", prompt)
        self.assertIn("Afrobeats", prompt)

    def test_missing_design_fields_fail_closed(self):
        qa = self._qa_with({
            "spelling_pass": True, "facts_only_pass": True, "taste_pass": True,
            "score": 9, "pass": True,
        })
        self.assertFalse(qa["pass"])

    def test_stylized_genre_fit_passes(self):
        qa = self._qa_with({
            "spelling_pass": True, "facts_only_pass": True, "taste_pass": True,
            "title_stylized": True, "genre_fit": True, "unrelated_style": "none",
            "score": 9, "pass": True,
        })
        self.assertTrue(qa["pass"])

    def test_art_director_prompt_requires_stylized_title_and_genre(self):
        sp = itf.ART_DIRECTOR_SYSTEM_PROMPT
        self.assertIn("CUSTOM STYLIZED TITLE TREATMENT", sp)
        self.assertIn("GENRE IS THE ENGINE", sp)
        self.assertIn("FORBIDDEN LOOKS", sp)
        self.assertIn("plaques", sp)
        self.assertIn('"title_treatment"', sp)
        self.assertIn('"genre_influence"', sp)

    def test_static_only_skips_animation(self):
        def fake_chat(messages, model="grok-4.3"):
            if messages[0]["content"] == itf.ART_DIRECTOR_SYSTEM_PROMPT:
                payload = {
                    "concept_title": "T", "visual_medium": "graphic", "concept_summary": "s",
                    "title_treatment": "chunky outlined letters filled with wax-print pattern",
                    "genre_influence": "sunset palette and speaker stacks",
                    "motion_hooks": ["speaker cones pump"], "image_prompt": "party flyer prompt",
                }
                return {"choices": [{"message": {"content": json.dumps(payload)}}], "usage": {}}
            return {"choices": [{"message": {"content": json.dumps({
                "spelling_pass": True, "facts_only_pass": True, "taste_pass": True,
                "title_stylized": True, "genre_fit": True, "unrelated_style": "none",
                "score": 9, "pass": True})}}], "usage": {}}

        seen = {}

        def fake_image(prompt, **kwargs):
            seen["prompt"] = prompt
            return {"data": [{"b64_json": _fake_jpeg_b64()}], "usage": {"cost_in_usd_ticks": 600_000_000}}

        def no_animate(**kwargs):
            raise AssertionError("animation must not run in static-only mode")

        with tempfile.TemporaryDirectory() as tmp:
            summary = itf.run_idea_to_flyer_pipeline(
                _sample_event(), tmp, chat_fn=fake_chat, image_fn=fake_image,
                animate_fn=no_animate, animate=False,
            )
            self.assertTrue(summary["ok"])
            self.assertFalse(summary["animated"])
            self.assertEqual(summary["costs_usd"]["animation"], 0.0)
            self.assertFalse((Path(tmp) / "flyer_animated.mp4").exists())
        self.assertIn("CUSTOM STYLIZED TITLE TREATMENT", seen["prompt"])


class TestAspectPreservingNormalization(unittest.TestCase):
    def test_3x4_flyer_keeps_aspect_ratio(self):
        from prompt import target_dimensions
        self.assertEqual(target_dimensions(864, 1152), (1080, 1440))
        self.assertEqual(target_dimensions(1080, 1350), (1080, 1350))

    def test_normalize_does_not_crop_top_of_3x4_flyer(self):
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            tmpd = Path(tmp)
            # 3:4 source video with a bright marker band at the very top (like title tops)
            src = tmpd / "src34.mp4"
            subprocess.run([
                "ffmpeg", "-y", "-v", "error", "-f", "lavfi",
                "-i", "color=c=black:s=864x1152:d=1:r=10,drawbox=x=0:y=0:w=864:h=24:color=white:t=fill",
                "-pix_fmt", "yuv420p", str(src)], check=True, timeout=60)
            from prompt import target_dimensions
            tw, th = target_dimensions(864, 1152)
            out = tmpd / "norm.mp4"
            ai_video.normalize_ai_video(src, out, target_w=tw, target_h=th)
            frame = tmpd / "f.png"
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(out), "-frames:v", "1", str(frame)],
                           check=True, timeout=30)
            arr = np.asarray(Image.open(frame).convert("L"))
            self.assertEqual(arr.shape, (1440, 1080))
            self.assertGreater(float(arr[:8, :].mean()), 200, "top marker band was cropped")


if __name__ == "__main__":
    unittest.main()
