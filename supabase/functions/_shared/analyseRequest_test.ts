import { assert, assertEquals } from "jsr:@std/assert@1";
import { MAX_TOTAL_BASE64_CHARS, parseAnalyseRequest } from "./analyseRequest.ts";
import { MAX_FRAMES } from "./analyse-flyer-prompt.ts";

Deno.test("single image request (the old shape) is unchanged", () => {
  const r = parseAnalyseRequest({ imageBase64: "AAAA", mimeType: "image/png" });
  assert(r.ok);
  assertEquals(r.value.imageUrls, ["data:image/png;base64,AAAA"]);
  assertEquals(r.value.mediaKind, "image");
  const d = parseAnalyseRequest({ imageBase64: "data:image/webp;base64,QQ" });
  assert(d.ok && d.value.imageUrls[0] === "data:image/webp;base64,QQ");
  const odd = parseAnalyseRequest({ imageBase64: "AAAA", mimeType: "text/html" });
  assert(odd.ok && odd.value.imageUrls[0].startsWith("data:image/jpeg;base64,"));
});

Deno.test("frames request: ordered, mediaKind kept, bad input rejected", () => {
  const frames = [1, 2, 3].map((n) => ({ imageBase64: `F${n}`, mimeType: "image/jpeg" }));
  const r = parseAnalyseRequest({ images: frames, mediaKind: "gif", imageBase64: "IGNORED" });
  assert(r.ok);
  assertEquals(r.value.imageUrls, ["data:image/jpeg;base64,F1", "data:image/jpeg;base64,F2", "data:image/jpeg;base64,F3"]);
  assertEquals(r.value.mediaKind, "gif");
  const dflt = parseAnalyseRequest({ images: frames, mediaKind: "bogus" });
  assert(dflt.ok && dflt.value.mediaKind === "video");
  const one = parseAnalyseRequest({ images: [frames[0]], mediaKind: "video" });
  assert(one.ok && one.value.mediaKind === "image");
  const plain = parseAnalyseRequest({ images: ["AAA", "BBB"] });
  assert(plain.ok && plain.value.imageUrls.length === 2);

  for (const bad of [{ images: [] }, { images: [{ mimeType: "image/jpeg" }] }, { images: [null] }, null, {}]) {
    const x = parseAnalyseRequest(bad);
    assert(!x.ok && x.status === 400, JSON.stringify(bad));
  }
  const many = parseAnalyseRequest({ images: Array.from({ length: MAX_FRAMES + 1 }, () => ({ imageBase64: "A" })) });
  assert(!many.ok && many.status === 400);
  const big = parseAnalyseRequest({ images: [{ imageBase64: "A".repeat(MAX_TOTAL_BASE64_CHARS + 1) }, { imageBase64: "B" }] });
  assert(!big.ok && big.status === 413);
});
