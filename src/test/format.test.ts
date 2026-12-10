import { describe, expect, it } from "vitest";
import { formatPhoneDisplay } from "@/lib/format";

describe("formatPhoneDisplay", () => {
  it("splits German numbers at the area code", () => {
    expect(formatPhoneDisplay("+4943177070")).toBe("0431 77070");
    expect(formatPhoneDisplay("+4940211211")).toBe("040 211211");
    expect(formatPhoneDisplay("+496131910910")).toBe("06131 910910");
    expect(formatPhoneDisplay("+495113811")).toBe("0511 3811");
  });
  it("leaves unknown or foreign numbers readable", () => {
    expect(formatPhoneDisplay("+4999912345")).toBe("099912345");
    expect(formatPhoneDisplay("+43 1 234567")).toBe("+43 1 234567");
  });
});
