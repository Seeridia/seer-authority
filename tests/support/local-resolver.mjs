// Only the isolated standalone test process loads this shim. No machine-wide
// DNS or trust changes. The provider still verifies TLS during logout.
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";

import { installGithubFixture } from "./github-fixture.mjs";
import { installGoogleFixture } from "./google-fixture.mjs";

installGithubFixture();
installGoogleFixture();
const lookup = dns.lookup;
dns.lookup = (host, ...args) => {
  const local = [
    "reader.test",
    "manager.test",
    "authority.test",
    "service.test",
    "access.authority.test",
  ].includes(host);
  return lookup(local ? "127.0.0.1" : host, ...args);
};
syncBuiltinESMExports();
