.PHONY: ui ui-check

ui:
	cd ui && npm ci --ignore-scripts
	echo 'module ignore' > ui/node_modules/go.mod
	cd ui && npm run build

ui-check:
	cd ui && npm run typecheck && npm run lint && npm test
