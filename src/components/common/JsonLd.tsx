/** Structured data (Schema.org JSON-LD) that tells Google and AI search what a page is about. Server-rendered, invisible to visitors. */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  // "<" is escaped so text inside the data can never close the script tag
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
