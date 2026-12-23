import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Glass } from "glisse";
import "glisse/styles.css";

// The site's four anchors, in page order. The tab that owns the section under
// the pill marks itself, so the nav always says where you are.
const LINKS = [
  { id: "player", label: "Player", href: "#player" },
  { id: "gallery", label: "Screens", href: "#gallery" },
  { id: "library", label: "Library", href: "#library" },
  { id: "questions", label: "Questions", href: "#questions" },
];

function Nav() {
  const [current, setCurrent] = useState(null);

  useEffect(() => {
    const sections = LINKS.map(link => document.getElementById(link.id)).filter(Boolean);
    const update = () => {
      const line = window.scrollY + 120;
      let found = null;
      for (const section of sections) if (section.offsetTop <= line) found = section.id;
      setCurrent(found);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <Glass className="glass-nav" variant="regular">
      <a className="glass-nav__brand" href="#top" aria-label="Wavy, back to top">
        <img src="assets/wavy-mark-96.png" alt="" width="30" height="30" />
        <span>Wavy</span>
      </a>
      <nav className="glass-nav__links" aria-label="Main navigation">
        {LINKS.map(link => (
          <a
            key={link.id}
            href={link.href}
            aria-current={current === link.id ? "true" : undefined}
          >
            {link.label}
          </a>
        ))}
      </nav>
    </Glass>
  );
}

const mount = document.querySelector(".site-header");
if (mount) {
  const host = document.createElement("div");
  host.className = "glass-nav-host";
  mount.replaceChildren(host);
  createRoot(host).render(<Nav />);
}
