# abhi-bypass

browserless bypass for abhi 0.8.1 (`@astrine-works/abhi`).

## Usage

Requires Node.js 20+.

```bash
node bypass.mjs http://localhost:8787/
```
options:
--ua <user-agent>    override the browser UA
--timeout <ms>       fetch timeout (default 15000)
--quiet              only print the final JSON result