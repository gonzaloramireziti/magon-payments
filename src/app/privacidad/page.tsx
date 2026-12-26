import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Política de privacidad · Magon",
  description: "Qué datos usa la aplicación de Magon Software conectada a Instagram.",
};

const link = { color: "#a78bfa" };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ marginTop: 32 }}>
      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>{title}</h2>
      {children}
    </section>
  );
}

/** Página pública que pide Meta para la app que publica en Instagram. */
export default function PrivacyPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#08080b",
        color: "#d4d4d8",
        fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        fontSize: 16,
        lineHeight: 1.6,
        padding: "48px 24px",
        boxSizing: "border-box",
      }}
    >
      <div style={{ maxWidth: 680, margin: "0 auto" }}>
        <h1 style={{ margin: "0 0 4px", fontSize: 28, color: "#f4f4f5" }}>Política de privacidad</h1>
        <p style={{ margin: 0, color: "#a1a1aa", fontSize: 14 }}>Última actualización: 26 de diciembre de 2026</p>

        <Section title="De qué se trata">
          <p>
            Esta política describe la aplicación que Magon Software usa para publicar contenido en Instagram. Es una herramienta interna: la usa el equipo de Magon
            para publicar videos en su propia cuenta.
          </p>
        </Section>

        <Section title="Qué datos usamos">
          <p>Al conectar una cuenta profesional de Instagram, la aplicación usa:</p>
          <ul>
            <li>El identificador de la cuenta.</li>
            <li>El permiso de acceso que entrega Meta para publicar en ella.</li>
            <li>Los videos y textos que publica nuestro equipo, y el estado y el enlace de cada publicación.</li>
          </ul>
          <p>No accede a mensajes privados, contraseñas ni datos de seguidores o de otras personas que usan Instagram.</p>
        </Section>

        <Section title="Para qué los usamos">
          <p>Solo para publicar en la cuenta conectada los videos que aprobó una persona del equipo, y para saber si la publicación salió bien.</p>
        </Section>

        <Section title="Con quién se comparten">
          <p>
            No vendemos datos ni los usamos para publicidad. Los videos y textos se envían a Meta para publicarlos. La información se guarda en los proveedores que
            alojan la aplicación: Vercel (servidores) y Supabase (base de datos y archivos).
          </p>
        </Section>

        <Section title="Cuánto tiempo se guardan">
          <p>
            Guardamos los videos, los textos y los datos de cada publicación mientras los necesitamos para administrar la cuenta. El permiso de acceso deja de funcionar
            cuando vence o cuando se lo quita desde la configuración de Instagram.
          </p>
        </Section>

        <Section title="Cómo pedir que se eliminen">
          <p>
            Para consultar, corregir o eliminar datos, escribinos por{" "}
            <a href="https://wa.me/5492317572350" style={link}>
              WhatsApp
            </a>{" "}
            o desde{" "}
            <a href="https://www.magonsoftware.com" style={link}>
              magonsoftware.com
            </a>
            .
          </p>
        </Section>
      </div>
    </main>
  );
}
