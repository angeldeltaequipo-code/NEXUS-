module.exports = {
  content: ["./public/**/*.html", "./public/**/*.js"],
  theme: {
    extend: {
      colors: {
        noche: '#0E1A26',      // fondo: calle de noche
        panel: '#132332',
        alzado: '#1A2E40',
        linea: '#24394D',
        tinta: '#E7EDF2',      // texto principal
        muted: '#8EA2B5',      // texto secundario
        placa: '#F4F6F8',      // blanco reflectante de la patente
        placatinta: '#12181E',
        alerta: '#F0464C',
        ok: '#3CC97E',
        precaucion: '#F2B640',
        termico: '#FF8A3D',     // detecciones de calor (drones)
        // compatibilidad con clases anteriores
        primary: '#E7EDF2', accent: '#F4F6F8',
      },
      fontFamily: {
        sans: ['Barlow', 'system-ui', 'sans-serif'],
        vial: ['"Barlow Condensed"', 'Barlow', 'sans-serif'],
      },
    },
  },
};
