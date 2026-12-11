package preview_test

import (
	"testing"

	"github.com/wahidyankf/media-glance/internal/domain/preview"
)

// @scenario specs/behaviours/media-viewer.feature: An image file is shown as an image
func TestBehaviourMediaImageNamesArePreviewedAsImages(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"photo.png", "diagram.svg"} {
		if got := preview.Kind(name, []byte("<svg/>"), 6); got != "image" {
			t.Fatalf("PreviewKind(%q) = %q, want image", name, got)
		}
	}
}

// @scenario specs/behaviours/media-viewer.feature: Audio and video files get the browser player controls
func TestBehaviourMediaAudioAndVideoNamesArePreviewedAsPlayers(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]string{"clip.mp3": "audio", "clip.mp4": "video"} {
		if got := preview.Kind(name, nil, 0); got != want {
			t.Fatalf("PreviewKind(%q) = %q, want %s", name, got, want)
		}
	}
}

// @scenario specs/behaviours/media-viewer.feature: An unsupported or binary file offers only a download
func TestBehaviourMediaBinaryFilesAreDownloadOnly(t *testing.T) {
	t.Parallel()

	content := []byte{'P', 'K', 0x03, 0x04, 0x00, 0xff}
	for _, name := range []string{"data.bin", "archive.zip"} {
		if got := preview.Kind(name, content, int64(len(content))); got != "download" {
			t.Fatalf("PreviewKind(%q) = %q, want download", name, got)
		}
	}
}
