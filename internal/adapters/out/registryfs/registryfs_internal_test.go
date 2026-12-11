package registryfs

import (
	"errors"
	"os"
	"testing"
)

func TestTempFromReportsCreationFailure(t *testing.T) {
	t.Parallel()
	failure := errors.New("no space")
	create := tempFrom(func(dir, pattern string) (*os.File, error) {
		if dir != "/state" || pattern != tempPattern {
			t.Errorf("forwarded %q %q", dir, pattern)
		}
		return nil, failure
	})
	if file, name, err := create("/state", tempPattern); !errors.Is(err, failure) || file != nil || name != "" {
		t.Fatal(file, name, err)
	}
}
