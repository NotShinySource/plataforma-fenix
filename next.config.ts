import type { NextConfig } from "next";

const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;

// Cabeceras de seguridad para todas las respuestas. La CSP se limita a
// directivas que no restringen scripts ni estilos: impiden que el sitio se
// muestre dentro de otro (clickjacking), que se cambie la URL base de los
// enlaces, que se carguen plugins y que un formulario envíe datos a otro sitio.
const cabecerasDeSeguridad = [
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["firebase-admin"],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: cabecerasDeSeguridad },
      // La copia de respaldo en Vercel no debe aparecer en los buscadores:
      // así el resultado siempre lleva al dominio oficial.
      {
        source: "/:path*",
        has: [{ type: "host", value: "(?<sub>.*)\\.vercel\\.app" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
    ];
  },
  images: {
    // Imágenes de la Landing subidas por el Administrador: solo las de
    // nuestro bucket de Storage. El parámetro "token" de cada enlace cambia,
    // por eso no se fija "search".
    remotePatterns: bucket
      ? [{ protocol: "https", hostname: "firebasestorage.googleapis.com", pathname: `/v0/b/${bucket}/o/**` }]
      : [],
  },
};

export default nextConfig;
