package mcpsdk

// The Hub refuses and canonicalises exactly what the gate does (fix round
// 1 of plan 4 Task 16): TestCanonSharedVectors runs the gate's shared
// vectors (testdata/canon_vectors.json, a byte copy of porelli/portcullis
// mcp-gate/tests/vectors/shared/canon_vectors.json, compared by core's
// CI; the gate's side is mcp-gate/src/canon.rs); the cases below are the
// hand-written ones.

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestCanonSharedVectors: every case of the gate's shared canon vectors
// gives the gate's answer: refused (canonical null), or the same
// canonical bytes and sha256.
func TestCanonSharedVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "canon_vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		About string `json:"about"`
		Cases []struct {
			Input struct {
				Text *string `json:"text"`
				Hex  *string `json:"hex"`
			} `json:"input"`
			Canonical *string `json:"canonical"`
			SHA256    *string `json:"sha256"`
		} `json:"cases"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		t.Fatalf("canon_vectors.json: %v", err)
	}
	if len(v.Cases) == 0 {
		t.Fatal("canon_vectors.json: no cases")
	}
	refused := 0
	for i, c := range v.Cases {
		var in []byte
		switch {
		case c.Input.Text != nil && c.Input.Hex == nil:
			in = []byte(*c.Input.Text)
		case c.Input.Hex != nil && c.Input.Text == nil:
			if in, err = hex.DecodeString(*c.Input.Hex); err != nil {
				t.Fatalf("case %d: hex: %v", i, err)
			}
		default:
			t.Fatalf("case %d: exactly one of text and hex", i)
		}
		if (c.Canonical == nil) != (c.SHA256 == nil) {
			t.Fatalf("case %d: canonical and sha256 must be both null or both set", i)
		}
		got, err := CanonicalArguments(json.RawMessage(in))
		if c.Canonical == nil {
			refused++
			if err == nil {
				t.Errorf("case %d %q: canonicalised to %s, the gate refuses it", i, in, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("case %d %q: refused (%v), the gate gives %s", i, in, err, *c.Canonical)
			continue
		}
		sum := sha256.Sum256(got)
		if string(got) != *c.Canonical || hex.EncodeToString(sum[:]) != *c.SHA256 {
			t.Errorf("case %d %q:\n got %s\nwant %s", i, in, got, *c.Canonical)
		}
	}
	if refused == 0 || refused == len(v.Cases) {
		t.Errorf("canon_vectors.json: %d of %d cases refused, want both kinds", refused, len(v.Cases))
	}
}

// Different raw inputs with the same meaning → the same canonical bytes,
// which are what the gate hashes AND forwards.
func TestCanonParitySameBytes(t *testing.T) {
	want := `{"a":"é","b":1,"c":[100,0.1,0,-2.5],"d":{"x":true,"y":null}}`
	for _, in := range []string{
		`{"b":1,"a":"é","c":[100,0.1,0,-2.5],"d":{"y":null,"x":true}}`,
		` { "d" : { "x" : true , "y" : null } , "c" : [ 1e2 , 0.10 , -0 , -2.50 ] , "b" : 1.0 , "a" : "é" } `,
	} {
		got, err := CanonicalArguments(json.RawMessage(in))
		if err != nil || string(got) != want {
			t.Errorf("%s → %s %v", in, got, err)
		}
	}
	for _, in := range []string{"", "null", " null "} {
		if got, err := CanonicalArguments(json.RawMessage(in)); err != nil || string(got) != "{}" {
			t.Errorf("%q → %s %v", in, got, err)
		}
	}
}

// Inputs that can't round-trip are refused, never silently changed.
func TestCanonParityRefuses(t *testing.T) {
	for name, in := range map[string]string{
		"big integer":        `{"a":12345678901234567890}`,
		"above safe integer": `{"a":9007199254740993}`,
		"2^53":               `{"a":9007199254740992}`,
		"big negative":       `{"a":-9007199254740992}`,
		"large float":        `{"a":1e300}`,
		"precision lost":     `{"a":0.30000000000000000001}`,
		"overflow":           `{"a":1e400}`,
		"huge exponent":      `{"a":1e-1000000}`,
		"long number":        `{"a":1.` + strings.Repeat("0", 100) + `1}`,
		"duplicate top":      `{"a":1,"a":2}`,
		"duplicate nested":   `{"a":{"x":1,"x":1}}`,
		"duplicate in array": `{"a":[{"x":1,"x":2}]}`,
		"duplicate escaped":  `{"a":1,"\u0061":1}`,
		"lone surrogate":     `{"a":"\ud800"}`,
		"line separator":     `{"a":"\u2028"}`,
		"paragraph raw":      "{\"a\":\"\u2029\"}",
		"invalid utf-8":      "{\"a\":\"\xff\"}",
		"not an object":      `[1]`,
		"string":             `"x"`,
		"trailing":           `{"a":1} {}`,
		"broken":             `{"a":`,
		"too deep":           `{"a":` + strings.Repeat("[", 70) + strings.Repeat("]", 70) + `}`,
	} {
		if got, err := CanonicalArguments(json.RawMessage(in)); err == nil {
			t.Errorf("%s: accepted as %s", name, got)
		}
	}
	// The largest safe integer is fine.
	if got, err := CanonicalArguments(json.RawMessage(`{"a":9007199254740991,"b":-9007199254740991}`)); err != nil || string(got) != `{"a":9007199254740991,"b":-9007199254740991}` {
		t.Errorf("safe integers: %s %v", got, err)
	}
}
