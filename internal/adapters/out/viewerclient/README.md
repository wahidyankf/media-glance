# Viewer client adapter

`viewerclient.go` talks to a running viewer over its authenticated loopback routes: it reads the identity the viewer
reports and asks a verified viewer to stop.
