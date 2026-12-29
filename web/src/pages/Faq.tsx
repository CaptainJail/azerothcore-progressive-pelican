import { DISCORD_CONTACT } from "../constants";

const items = [
  {
    q: "¿Qué necesito para jugar?",
    a: "Un PC con Windows de 64 bits, el launcher de Forge of Azeroth y tu propio cliente de World of Warcraft 3.3.5a (Wrath of the Lich King).",
  },
  {
    q: "¿Cuesta dinero jugar?",
    a: "No. El servidor es para una comunidad pequeña y no hay suscripciones ni ventajas por dinero real.",
  },
  {
    q: "¿Puedo comprar FOC con dinero real?",
    a: "No. El FOC solo se consigue con oro del juego. No hay compras de moneda, personajes ni cuentas por dinero real.",
  },
  {
    q: "¿Puedo vender FOC, oro o personajes a otros jugadores?",
    a: "No está permitido el RMT: vender o comprar moneda, oro, personajes o cuentas por dinero real, dentro o fuera del juego. Las cuentas que lo hagan pueden ser sancionadas.",
  },
  {
    q: "¿Cómo recupero mi contraseña?",
    a: DISCORD_CONTACT + " Por seguridad, los códigos de recuperación se emiten manualmente.",
  },
  {
    q: "¿Qué es el mercado de personajes?",
    a: "Un mercado opcional para publicar o comprar personajes con FOC conseguido con oro. No implica dinero real ni transferencias entre servidores.",
  },
];

export function Faq() {
  return (
    <section className="section narrow-page" aria-labelledby="faq-title">
      <p className="eyebrow">Preguntas frecuentes</p>
      <h1 id="faq-title">Antes de entrar al reino</h1>
      <div className="faq-list">
        {items.map((item, index) => (
          <details className="faq-item" key={item.q} open={index === 0}>
            <summary>{item.q}</summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
