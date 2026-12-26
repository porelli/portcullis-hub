import { describe, it, expect } from "vitest";
import {
  pickMatches,
  pickProblem,
  pickCanonical,
  type PickSource,
} from "./pick";

// TestPickerJS, case for case (web/directory.js PortcullisPicker.matchItems
// and excludedSet), over the people app's source (pickSource).
const SRC: PickSource = {
  people: [
    {
      name: "<img src=x onerror=alert(1)>",
      display: 'Mal "lory" <b>',
      email: 'x"y@e.org',
    },
    { name: "alice", display: "Alice Liddell", email: "alice@example.org" },
    { name: "bob", display: "Bob", email: "bob@example.org" },
    { name: "carol", display: "Carol", email: "carol@example.org" },
    { name: "admin", display: "Bootstrap admin", protected: true },
  ],
  groups: [
    { name: "ops<script>" },
    { name: "ops_b", rule: true },
    { name: "ops_c", builtin: true },
    { name: "Office_Milan" },
  ],
};

describe("pickMatches", () => {
  it("matching, exclusions and refused choices", () => {
    // By display name and by email, case-insensitively.
    expect(pickMatches("person", "LIDD", SRC, [])).toEqual(["alice"]);
    expect(pickMatches("person", "bob@", SRC, [])).toEqual(["bob"]);
    // Hostile names are plain values (React renders them as text).
    expect(pickMatches("person", "mal", SRC, [])).toEqual([
      "<img src=x onerror=alert(1)>",
    ]);
    expect(pickMatches("group", "OPS", SRC, [])).toEqual([
      "ops<script>",
      "ops_b",
      "ops_c",
    ]);

    // Prefix first (the name's, then another field's), then substring; ties keep the list order.
    const src: PickSource = {
      people: [
        { name: "xcar", display: "" },
        { name: "bob", display: "Carla" },
        { name: "carl", display: "" },
      ],
      groups: [],
    };
    expect(pickMatches("person", "car", src, [])).toEqual([
      "carl",
      "bob",
      "xcar",
    ]);

    // Exclusions are case-insensitive.
    expect(pickMatches("person", "", SRC, ["BOB"])).toEqual([
      "<img src=x onerror=alert(1)>",
      "alice",
      "carol",
      "admin",
    ]);
    // A textarea's lines: every line of an excluded entry counts.
    expect(
      pickMatches("person", "ca", SRC, ["bob", "alice\n\n carol "]),
    ).toEqual([]);
    expect(pickMatches("person", "", SRC, ["bob", "alice\ncarol"])).toEqual([
      "<img src=x onerror=alert(1)>",
      "admin",
    ]);

    // At most 8.
    const many: PickSource = {
      people: Array.from({ length: 20 }, (_, i) => ({ name: "user" + i })),
      groups: [],
    };
    expect(pickMatches("person", "user", many, [])).toHaveLength(8);

    // The bootstrap admin (protected) is never offered in a population field…
    expect(pickMatches("person", "adm", SRC, [], { population: true })).toEqual(
      [],
    );
    expect(pickMatches("person", "adm", SRC, [])).toEqual(["admin"]);
    // …and refused when typed there.
    expect(pickProblem("person", "admin", SRC, { population: true })).toBe(
      "refused",
    );
    expect(pickProblem("person", "admin", SRC)).toBe("");

    // Nothing matches: none; an empty source: none.
    expect(pickMatches("group", "zzz", SRC, [])).toEqual([]);
    expect(pickMatches("person", "a", { people: [], groups: [] }, [])).toEqual(
      [],
    );
  });

  it("pick problems: empty, unknown, case, refused", () => {
    expect(pickProblem("group", "", SRC)).toBe("empty");
    expect(pickProblem("group", "   ", SRC)).toBe("empty");
    expect(pickProblem("group", "ghost", SRC)).toBe("unknown");
    expect(pickProblem("group", "office_milan", SRC)).toBe("case");
    expect(pickCanonical("group", "office_milan", SRC)).toBe("Office_Milan");
    expect(pickProblem("group", "Office_Milan", SRC)).toBe("");
    expect(pickProblem("group", " ops_b ", SRC)).toBe("");

    expect(pickProblem("person", "", SRC, { population: true })).toBe("empty");
    expect(pickProblem("person", "dave", SRC, { population: true })).toBe(
      "unknown",
    );
    expect(pickProblem("person", "BOB", SRC, { population: true })).toBe(
      "case",
    );
    expect(pickCanonical("person", "BOB", SRC)).toBe("bob");
    expect(pickProblem("person", "bob", SRC, { population: true })).toBe("");
    expect(pickProblem("person", "admin", SRC, { population: true })).toBe(
      "refused",
    );
    expect(pickProblem("person", "ADMIN", SRC, { population: true })).toBe(
      "refused",
    );
    expect(pickCanonical("person", "nobody", SRC)).toBe("");
  });
});
