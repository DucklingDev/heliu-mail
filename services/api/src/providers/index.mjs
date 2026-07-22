import { gmailProvider } from "./gmail.mjs";
import { microsoftProvider } from "./microsoft.mjs";
import { qqProvider } from "./qq.mjs";

const providers = { gmail: gmailProvider, microsoft: microsoftProvider, qq: qqProvider };

export function providerFor(id) {
  const provider = providers[id];
  if (!provider) throw new Error(`Unsupported provider: ${id}`);
  return provider;
}

export { providers };
