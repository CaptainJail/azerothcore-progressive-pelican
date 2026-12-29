import { SectionIntro } from "./ui/SectionIntro";
import { MedievalIcon } from "./MedievalIcon";

const features = [
  { icon: "castle", title: "Progresión por fases", text: "El reino avanza por capítulos de Wrath of the Lich King, con contenido y dificultad pensados para jugar despacio." },
  { icon: "anvil", title: "Parches automáticos", text: "El launcher verifica cada archivo y aplica las actualizaciones del servidor sin que tengas que tocar nada." },
  { icon: "coins", title: "Tienda y subastas", text: "Compra monturas y consumibles, puja en la Casa de Subastas y consulta tu inventario desde el launcher." },
  { icon: "round-shield", title: "FOC solo con oro", text: "La moneda del reino se obtiene con oro del juego. No se vende por dinero real ni hay ventajas por donar." },
  { icon: "crossed-swords", title: "Mercado de personajes", text: "Publica o compra personajes con FOC, con su modelo 3D, su equipo y su progreso." },
  { icon: "tied-scroll", title: "Amigos y mensajería", text: "Añade a tus compañeros de raid y háblales desde el launcher aunque no estén conectados." },
];

export function Features() {
  return (
    <section className="section" aria-labelledby="features-title">
      <SectionIntro eyebrow="Qué tiene el reino" title="Hecho para una comunidad pequeña" description="Las herramientas del launcher y del juego trabajan juntas, sin cuentas duplicadas." />
      <div className="features-grid">
        {features.map((feature) => (
          <article className="feature-card relic-card" key={feature.title}>
            <span className="feature-icon" aria-hidden="true"><MedievalIcon name={feature.icon} size={26} /></span>
            <h3>{feature.title}</h3>
            <p>{feature.text}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
