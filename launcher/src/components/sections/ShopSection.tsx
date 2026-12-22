import { Coins, ScrollText, ShieldCheck, ShoppingBag } from "lucide-react";
import { SectionIntro } from "../ui/SectionIntro";
import { Panel } from "../ui/Panel";
import { ShopFeatureCard } from "../shop/ShopFeatureCard";

/** Sección de tienda: presentación de lo que se conectará al catálogo del VPS. */
export function ShopSection() {
  return (
    <div className="section-stack">
      <SectionIntro
        eyebrow="Tienda del reino"
        title="Monturas para tu leyenda"
        description="La tienda tendrá el mismo catálogo y las mismas reglas que el reino: oro del personaje, requisitos reales y ninguna compra que el servidor no pueda validar."
      />
      <Panel className="shop-hero-panel">
        <span className="shop-hero-glow" aria-hidden="true" />
        <div className="shop-hero-copy">
          <div className="empty-glyph shop-glyph"><ShoppingBag size={32} aria-hidden="true" /></div>
          <p className="eyebrow">Próxima fase</p>
          <h2>El catálogo aún no está conectado</h2>
          <p>Estamos moviendo la tienda al launcher. Aquí aparecerán las monturas, sus requisitos de logro o Hardcore, el saldo de oro y el estado de tus compras cuando el servicio del VPS esté publicado.</p>
        </div>
      </Panel>
      <div className="shop-features">
        <ShopFeatureCard index="01" icon={<Coins size={22} aria-hidden="true" />} title="Compra con oro" description="El precio se valida en el servidor y se descuenta del personaje que elijas, nunca desde el launcher." />
        <ShopFeatureCard index="02" icon={<ShieldCheck size={22} aria-hidden="true" />} title="Logros y Hardcore" description="Cada montura mostrará su requisito real y el estado de tu personaje antes de habilitar la compra." />
        <ShopFeatureCard index="03" icon={<ScrollText size={22} aria-hidden="true" />} title="Historial claro" description="Tus compras quedarán registradas con la fecha, el personaje y el precio aplicado." />
      </div>
    </div>
  );
}
