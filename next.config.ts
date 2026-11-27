import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["magon-pay-react"],
  // libsodium (cifrado de secretos de GitHub) no se deja empaquetar: Node lo carga directo.
  serverExternalPackages: ["libsodium-wrappers"],
  // Demos para prospectos: /prospects/<tipo> sirve public/prospects/<tipo>/index.html.
  async rewrites() {
    return [{ source: "/prospects/:type", destination: "/prospects/:type/index.html" }];
  },
};

export default nextConfig;
