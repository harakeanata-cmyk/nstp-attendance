const test = require("node:test");
const assert = require("node:assert/strict");
const bwipjs = require("bwip-js");

test("student attendance IDs can be rendered as Code 128 PNG barcodes", async () => {
  const png = await bwipjs.toBuffer({
    bcid: "code128",
    text: "student-attendance-token_123",
    scale: 3,
    height: 15,
    includetext: true,
    textxalign: "center",
    paddingwidth: 8,
    paddingheight: 8
  });
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});
