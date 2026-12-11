# Owner pipe adapter

`ownerpipe.go` makes the inherited ownership pipe interruptible, so closing it ends a blocked read during shutdown
even while the owner keeps its end open.
