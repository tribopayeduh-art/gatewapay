# Security dependencies

These pinned upstream packages are fetched from the npm registry and vendored for the
Sites Worker (no Node.js runtime or network import required). Each upstream source
file is unchanged except for an enclosing CommonJS module wrapper. Licenses are
provided beside the source.

| Package | Version | Upstream repository | npm tarball integrity |
|---|---|---|---|
| secure-json-parse | 4.1.1 | https://github.com/fastify/secure-json-parse | sha512-lnd81MQEZKjhW/Gd2TQqdd4XP6QYNdDW/EP+I7nTrFHP9y2LmaGPIHk9xsnzcOiEr1c39c/e84xFgGviQKBTRw== |
| ipaddr.js | 2.5.0 | https://github.com/whitequark/ipaddr.js | sha512-aq+t5NAc+cS6rZQQVWC2x98CPqGtKKTMDd4Gaodv0wShnItdKg/51djkGJ1hqH+Oy0ivDftCbSLCQob8zso01w== |

Existing SimpleWebAuthn is retained. These packages are not a WAF or a substitute
for independent security review. Review advisories and pin new releases explicitly.
