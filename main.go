// Command media-glance is the viewer server of the media-glance Neovim plugin. The plugin starts it with serve, and
// the list, stop, and version commands manage running viewers; internal/wiring assembles the program.
package main

import (
	"context"
	"os"

	"github.com/wahidyankf/media-glance/internal/wiring"
)

func main() {
	os.Exit(wiring.Run(context.Background(), wiring.System()))
}
