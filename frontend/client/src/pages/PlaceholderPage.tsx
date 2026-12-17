// PlaceholderPage — TEMPORARY fallback only.
//
// The page workers replace this with the real page components. It exists so
// a route can render something before its page is built, and so the scaffold
// can be exercised end-to-end. Do NOT import it from App.tsx — App imports
// the real page modules from src/pages/.

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        <p>This page is being built by the page worker.</p>
      </div>
    </div>
  );
}

export default PlaceholderPage;
