import { jsonLdString } from '@/lib/seo';

/** Bloque de datos estructurados (no es JavaScript ejecutable, por lo que la CSP no lo bloquea). */
export default function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(data) }} />;
}
