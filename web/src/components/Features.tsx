const features = [
  { icon: "🗺️", title: "Progresión por fases", text: "El reino avanza por capítulos de Wrath of the Lich King, con contenido y dificultad pensados para jugar despacio." },
  { icon: "🛠️", title: "Parches automáticos", text: "El launcher verifica cada archivo y aplica las actualizaciones del servidor sin que tengas que tocar nada." },
  { icon: "🛍️", title: "Tienda y subastas", text: "Compra monturas y consumibles, puja en la Casa de Subastas y consulta tu inventario desde el launcher." },
  { icon: "🪙", title: "FOC solo con oro", text: "La moneda del reino se obtiene con oro del juego. No se vende por dinero real ni hay ventajas por donar." },
  { icon: "⚔️", title: "Mercado de personajes", text: "Publica o compra personajes con FOC, con su modelo 3D, su equipo y su progreso." },
  { icon: "💬", title: "Amigos y mensajería", text: "Añade a tus compañeros de raid y háblales desde el launcher aunque no estén conectados." },
];

export function Features() {
  return (
    <section className="section" aria-labelledby="features-title">
      <p className="eyebrow">Qué tiene el reino</p>
      <h2 id="features-title">Hecho para una comunidad pequeña</h2>
      <div className="features-grid">
        {features.map((feature) => (
          <article className="feature-card" key={feature.title}>
            <span className="feature-icon" aria-hidden="true">{feature.icon}</span>
            <h3>{feature.title}</h3>
            <p>{feature.text}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
