package diag_test

import (
	"bytes"
	"errors"
	"testing"

	"github.com/wahidyankf/media-glance/internal/adapters/out/diag"
)

func TestReportWritesLabelAndError(t *testing.T) {
	t.Parallel()
	var out bytes.Buffer
	logger := diag.New(&out)
	logger.Report("watch setup", errors.New("boom"))
	if out.String() != "watch setup: boom\n" || logger.Writer() != &out {
		t.Fatalf("%q", out.String())
	}
}
