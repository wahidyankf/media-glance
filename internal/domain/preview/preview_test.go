package preview_test

import (
	"testing"

	"github.com/wahidyankf/media-glance/internal/domain/preview"
)

func TestPreviewKind(t *testing.T) {
	t.Parallel()

	for _, row := range []struct {
		name    string
		content []byte
		size    int64
		want    string
	}{
		{"plan.md", []byte("# Plan"), 6, "markdown"},
		{"code.html", []byte("<script>evil()</script>"), 21, "text"},
		{"asset.svg", []byte("<svg/>"), 6, "image"},
		{"book.pdf", nil, 10, "pdf"},
		{"clip.mp4", nil, 10, "video"},
		{"voice.mp3", nil, 10, "audio"},
		{"unknown", []byte("plain text"), 10, "text"},
		{"unknown", []byte{0, 1, 2}, 3, "download"},
		{"large.md", []byte("# Plan"), 2*1024*1024 + 1, "download"},
	} {
		t.Run(row.name+row.want, func(t *testing.T) {
			t.Parallel()

			if got := preview.Kind(row.name, row.content, row.size); got != row.want {
				t.Fatalf("kind=%s want=%s", got, row.want)
			}
		})
	}
}
