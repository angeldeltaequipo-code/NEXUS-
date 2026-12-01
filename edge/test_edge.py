"""Tests del nodo edge (sin cámara): python3 -m unittest edge/test_edge.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from edge_daemon import Confirmador, analizar, candidatos, color_vehiculo, recolectar_telemetria  # noqa: E402
import json, tempfile  # noqa: E402


class TestPatentes(unittest.TestCase):
    def test_formatos(self):
        self.assertEqual(analizar("BBCC·12"), "BBCC-12")
        self.assertEqual(analizar("bb-cc-11"), "BBCC-11")
        self.assertEqual(analizar("HL 4521"), "HL-4521")
        self.assertEqual(analizar("RJKTB3"), "RJKT-83")  # corrección OCR
        self.assertIsNone(analizar("CHILE"))
        self.assertIsNone(analizar("HOLA MUNDO"))

    def test_une_textos_separados(self):
        res = [("BBCC", 0.9, (100, 50, 200, 90)), ("12", 0.88, (210, 52, 250, 90)), ("CHILE", 0.9, (130, 20, 180, 40))]
        self.assertEqual([c[0] for c in candidatos(res, 0.6)], ["BBCC-12"])

    def test_confirmacion_por_votos_y_dedup(self):
        c = Confirmador(n_confirmar=2, conf_directa=0.95, dedup_s=30)
        # Lecturas normales: decide al juntar 4 votos (y vota carácter a carácter)
        self.assertIsNone(c.registrar("BBCC-12", 0.80, ahora=100.0))
        self.assertIsNone(c.registrar("B8CC-12", 0.70, ahora=100.2))   # error OCR, mismo auto
        self.assertIsNone(c.registrar("BBCC-12", 0.82, ahora=100.4))
        self.assertEqual(c.registrar("BBCC-12", 0.81, ahora=100.6), "BBCC-12")
        # Mismo vehículo dentro del dedup: no se repite
        self.assertIsNone(c.registrar("BBCC-12", 0.99, ahora=110))
        # Lectura muy segura: basta con 2 lecturas
        self.assertIsNone(c.registrar("RJKT-83", 0.90, ahora=111))
        self.assertEqual(c.registrar("RJKT-83", 0.97, ahora=111.3), "RJKT-83")
        # Pasado el dedup, el mismo auto vuelve a informarse
        self.assertIsNone(c.registrar("BBCC-12", 0.99, ahora=150))
        self.assertEqual(c.registrar("BBCC-12", 0.99, ahora=150.3), "BBCC-12")

    def test_vehiculo_que_sale_de_cuadro(self):
        c = Confirmador(n_confirmar=2, conf_directa=0.95, dedup_s=30)
        c.registrar("GHSW-19", 0.8, ahora=200.0)
        c.registrar("GHSW-19", 0.8, ahora=200.3)
        self.assertEqual(c.vencidas(ahora=200.5), [])          # aún en cuadro
        self.assertEqual(c.vencidas(ahora=201.5), ["GHSW-19"])  # dejó de verse: se decide


class TestColor(unittest.TestCase):
    def _auto(self, bgr):
        import numpy as np
        img = np.full((400, 600, 3), (70, 72, 78), np.uint8)     # pavimento
        img[80:360, 60:540] = bgr                                 # frente del auto
        img[250:300, 220:380] = (240, 240, 235)                   # patente blanca
        img[262:290, 240:360] = (15, 15, 15)                      # letras
        return img, (220, 250, 380, 300)

    def test_colores_de_carroceria(self):
        casos = {"gris": (150, 150, 155), "rojo": (40, 40, 200), "negro": (30, 30, 30), "azul": (180, 110, 30),
                 "verde": (60, 140, 50), "blanco": (225, 225, 230), "cafe": (35, 60, 120), "amarillo": (20, 200, 230)}
        for esperado, bgr in casos.items():
            img, caja = self._auto(bgr)
            self.assertEqual(color_vehiculo(img, caja), esperado, f"{esperado} {bgr}")

    def test_sin_datos(self):
        self.assertIsNone(color_vehiculo(None, (0, 0, 10, 10)))
        img, _ = self._auto((40, 40, 200))
        self.assertIsNone(color_vehiculo(img, (10, 10, 15, 12)))  # caja diminuta


class TestTelemetria(unittest.TestCase):
    def test_fuentes_externas(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump({"bateria_pct": 71, "solar_w": 180.5, "cargando": True, "lista": [1]}, f)
        t = recolectar_telemetria({"enlace": "starlink", "tele_archivo": f.name,
                                   "tele_cmd": 'echo \'{"latencia_ms": 33, "bajada_mbps": 150}\''})
        self.assertEqual(t["enlace"], "starlink")
        self.assertEqual(t["bateria_pct"], 71)
        self.assertEqual(t["latencia_ms"], 33)
        self.assertNotIn("lista", t)
        self.assertIn("disco_pct", t)

    def test_fuente_rota_no_falla(self):
        t = recolectar_telemetria({"tele_archivo": "/no/existe.json", "tele_cmd": "exit 1"})
        self.assertIsInstance(t, dict)


if __name__ == "__main__":
    unittest.main()


def test_api_insegura():
    from edge_daemon import api_insegura
    assert api_insegura("http://nexus.ejemplo.cl")
    assert api_insegura("http://200.1.2.3:3000")
    assert not api_insegura("https://nexus.ejemplo.cl")
    assert not api_insegura("http://nexus-server:3000")
    assert not api_insegura("http://192.168.1.20:3000")
    assert not api_insegura("http://localhost:3000")
