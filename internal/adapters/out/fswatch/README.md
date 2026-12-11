# Filesystem watch adapter

`fswatch.go` adapts fsnotify to the application's watch subscription. One goroutine per subscription forwards change
events as signals and ends when the subscription closes.
