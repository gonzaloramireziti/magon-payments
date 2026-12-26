import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["magon-pay-react"],
  // libsodium (cifrado de secretos de GitHub) no se deja empaquetar: Node lo carga directo.
  // El lienzo y ffmpeg (videos de Marketing) traen binarios: también se cargan directo.
  serverExternalPackages: ["libsodium-wrappers", "@napi-rs/canvas", "ffmpeg-static"],
  // Archivos que el armado de videos lee en tiempo de ejecución y el empaquetado no detecta.
  outputFileTracingIncludes: {
    "/api/admin/marketing/render": ["./node_modules/ffmpeg-static/ffmpeg*", "./public/brand/magon-logo.png"],
  },
  // Demos para prospectos: /prospects/<tipo> sirve public/prospects/<tipo>/index.html.
  async rewrites() {
    return [{ source: "/prospects/:type", destination: "/prospects/:type/index.html" }];
  },
};

export default nextConfig;
