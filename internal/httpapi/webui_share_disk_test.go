package httpapi

import (
	"strings"
	"testing"
)

// The disk breakdown's engine-wide slices (contract §11.11 "Images",
// "App backups"), on STORAGE's docker_data disk (1000 B, 700 B used).
const shareExtras = `
const ext = st => {
  st = JSON.parse(JSON.stringify(st));
  st.disks[0].core_backups = '/opt/portcullis/backups';
  st.backups = { alloc_bytes: 25, archives: 3, partial: false, dev: 7, inside: 'hub_data' };
  st.images = [{ server: 'primary', total: 9, core: { count: 1, untagged: 0, bytes: 20, bytes_max: 40 },
    other: { count: 0, untagged: 0, bytes: null, bytes_max: 0 }, unused: { count: 5, untagged: 2, bytes: 100, bytes_max: 150 } }];
  return st;
};
const keys = d => d.slices.map(s => s.key + '=' + s.value).join(' ');
const fits = d => d.slices.reduce((a, s) => a + s.value, 0) === d.total && d.slices.every(s => s.value >= 0 && s.value <= d.total);
`

// TestShareDiskBreakdownNode: the backups come out of core's data volume
// (once), core's and unused images get their own rows (the lower bound,
// with the upper one), "Other used" is the remainder and says what it
// holds (core's backups on the checkout's disk), the card says how to
// reclaim space on the host; the slices still sum to the disk.
func TestShareDiskBreakdownNode(t *testing.T) {
	r := shareEval(t, shareExtras+`
const st = ext(STORAGE);
const d = D.slices(VIEW, 'storage', 'primary', { storage: st, dev: 7 });
r.keys = keys(d);
r.fits = fits(d);
r.missing = d.missing;
const by = Object.fromEntries(d.slices.map(s => [s.key, s]));
r.unusedHint = by['unused-images'].hint;
r.unusedUpTo = by['unused-images'].upTo;
r.coreHint = by['core-images'].hint;
r.backupsHint = by.backups.hint;
r.otherHint = by.other.hint;
r.tip = d.tip;
// The folders disk: no images, no tip; "Other used" without the engine's parts.
const f = D.slices(VIEW, 'storage', 'primary', { storage: st, dev: 9 });
r.folderOther = f.slices.find(s => s.key === 'other').hint;
r.folderTip = f.tip;
r.folderKeys = keys(f);
// Backups on another disk than core's volume: their own disk only, core whole.
const st2 = ext(STORAGE); st2.backups = { alloc_bytes: 10, archives: 1, dev: 2081 };
r.apart7 = keys(D.slices(VIEW, 'storage', 'primary', { storage: st2, dev: 7 }));
r.apart = keys(D.slices(VIEW, 'storage', 'primary', { storage: st2, dev: 2081 }));
// More backups than the volume read (measured apart): core never below 0.
const st3 = ext(STORAGE); st3.backups.alloc_bytes = 90;
r.over = keys(D.slices(VIEW, 'storage', 'primary', { storage: st3, dev: 7 }));
// No shared sizes (Podman): the sizes summed, said so; the Podman tip.
const st4 = ext(STORAGE); st4.images[0].unused.bytes = null;
const pod = JSON.parse(JSON.stringify(VIEW)); pod.engine = { runtime: 'podman' };
const p = D.slices(pod, 'storage', 'primary', { storage: st4, dev: 7 });
r.podUnused = p.slices.find(s => s.key === 'unused-images');
r.podTip = p.tip;
// None unused: only the build cache command.
const st5 = ext(STORAGE); st5.images[0].unused = { count: 0, untagged: 0, bytes: null, bytes_max: 0 };
const n = D.slices(VIEW, 'storage', 'primary', { storage: st5, dev: 7 });
r.noneKeys = keys(n);
r.noneTip = n.tip;
// The list failed / Kubernetes: a reason row, never a 0 slice.
const st6 = ext(STORAGE); st6.images = [{ server: 'primary', error: 'not measured on Kubernetes' }];
const k = D.slices(VIEW, 'storage', 'primary', { storage: st6, dev: 7 });
r.errMissing = k.missing;
r.errKeys = keys(k);
// A worker's engine disk: not measured there; no tip, no backups.
const w = D.slices(VIEW, 'storage', 'w1', { storage: st, dev: 7 });
r.workerMissing = w.missing;
r.workerKeys = keys(w);
r.workerTip = w.tip;
`)
	want := map[string]string{
		"keys":          `"app:a=160 app:b=40 core=35 backups=25 images=300 core-images=20 unused-images=100 other=20 free=300"`,
		"fits":          `true`,
		"missing":       `[]`,
		"unusedHint":    `"5 images no container uses (old versions left by updates, apps turned off or removed, 2 without a tag); at least this much: layers shared with other images aren't counted"`,
		"unusedUpTo":    `150`,
		"coreHint":      `"1 image Portcullis core's containers use; at least this much: layers shared with other images aren't counted"`,
		"backupsHint":   `"3 backups of app instances, kept by the Hub"`,
		"otherHint":     `"Not measured by the Hub: the system and files outside Portcullis, container logs, the writable layers of containers Portcullis doesn't list, the engine's build cache and Portcullis core's own backups (/opt/portcullis/backups)"`,
		"tip":           `"To free space, run on the host: docker image prune -a (unused images; an app you turn on again pulls its own back) and docker builder prune (the build cache)."`,
		"folderOther":   `"Not measured by the Hub: the system and files outside Portcullis"`,
		"folderTip":     `""`,
		"folderKeys":    `"folders=80 other=20 free=400"`,
		"apart7":        `"app:a=160 app:b=40 core=60 images=300 core-images=20 unused-images=100 other=20 free=300"`,
		"apart":         `"backups=10 other=0 free=90"`,
		"over":          `"app:a=160 app:b=40 core=0 backups=90 images=300 core-images=20 unused-images=100 other=0 free=290"`,
		"podTip":        `"To free space, run on the host: podman image prune -a (unused images; an app you turn on again pulls its own back)."`,
		"noneKeys":      `"app:a=160 app:b=40 core=35 backups=25 images=300 core-images=20 other=120 free=300"`,
		"noneTip":       `"To free space, run on the host: docker builder prune (the build cache)."`,
		"errMissing":    `[{"label":"Unused images","why":"not measured on Kubernetes"}]`,
		"errKeys":       `"app:a=160 app:b=40 core=35 backups=25 images=300 other=140 free=300"`,
		"workerMissing": `[{"label":"Unused images","why":"not measured on workers yet"}]`,
		"workerKeys":    `"app:c=20 other=30 free=50"`,
		"workerTip":     `""`,
	}
	for k, w := range want {
		if g := jsonOf(r[k]); g != w {
			t.Errorf("%s = %s, want %s", k, g, w)
		}
	}
	pu, _ := r["podUnused"].(map[string]any)
	if pu["value"] != float64(150) || !strings.HasSuffix(pu["hint"].(string), "; layers they share may be counted more than once") || pu["upTo"] != nil {
		t.Errorf("podman unused = %v", pu)
	}
}

// TestShareDiskHintsRenderNode: each hint is in the legend (escaped) and
// in its slice's tooltip and accessible name, with the upper bound; the
// reclaim tip is under the legend; nothing a hint carries is markup.
func TestShareDiskHintsRenderNode(t *testing.T) {
	r := shareRender(t, shareExtras+`
const st = ext(STORAGE);
st.disks[0].core_backups = '/opt/<b>x</b>';
S.render(el, { view: VIEW, storage: st, server: 'primary', window: 'last' });
r.html = el.innerHTML;
`)
	h, _ := r["html"].(string)
	for _, want := range []string{
		`<span class="share-hint">5 images no container uses (old versions left by updates, apps turned off or removed, 2 without a tag); at least this much: layers shared with other images aren&#39;t counted (up to 150 B)</span>`,
		`Portcullis core&#39;s own backups (/opt/&lt;b&gt;x&lt;/b&gt;)`,
		`data-share-sub="100 B · 10 % — 5 images no container uses`,
		`aria-label="Unused images: 100 B · 10 % — 5 images`,
		`<p class="share-cap share-reclaim" data-share-reclaim>To free space, run on the host: docker image prune -a`,
		`>App backups<span class="share-hint">3 backups of app instances, kept by the Hub</span>`,
	} {
		if !strings.Contains(h, want) {
			t.Errorf("render lacks %q", want)
		}
	}
	if strings.Contains(h, "<b>x</b>") {
		t.Error("a hint carried markup")
	}
}
