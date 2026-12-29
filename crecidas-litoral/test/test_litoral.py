"""[r79 · 10] Tests de litoral.py sin red: las alturas, las fechas, la firma y la llave. Correr: python -I -m unittest discover -s test -p "test_*.py"
(dentro de crecidas-litoral/). La composición de las teselas la prueba prueba_componer.py."""
import datetime, json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import litoral as L  # noqa: E402

J = {'medido': [{'fecha': '2026-11-17', 'h': 6.24}, {'fecha': '2026-11-18', 'h': 6.25}, {'fecha': 'mal', 'h': 1}],
     'pronostico': {'dias': [{'fecha': '2026-11-18', 'p50': 9.9}, {'fecha': '2026-11-19', 'p50': 6.3}, {'fecha': '2026-11-20', 'p50': None}]}}


class Litoral(unittest.TestCase):
    def test_alturas(self):
        a = L.alturas_de(J)
        self.assertEqual(a['2026-11-18'], {'h': 6.25, 'tipo': 'medido'}, 'lo medido manda sobre el pronóstico del mismo día')
        self.assertEqual(a['2026-11-19'], {'h': 6.3, 'tipo': 'pronostico'})
        self.assertNotIn('2026-11-20', a); self.assertNotIn('mal', a)

    def test_fechas_y_firma(self):
        alt = {'lapaz': L.alturas_de(J), 'goya': {'2026-10-01': {'h': 5, 'tipo': 'medido'}}}
        f = L.fechas_de(alt, 30)
        self.assertEqual(f[0] >= '2026-10-20', True, 'desde 29 días antes de la última medida')
        self.assertEqual(f[-1], '2026-11-19')
        f1 = L.firma_de(alt, f); alt['lapaz']['2026-11-19']['h'] = 6.31
        self.assertNotEqual(f1, L.firma_de(alt, f), 'un pronóstico que cambia cambia la firma')

    def test_sesenta_dias(self):
        d0 = datetime.date(2026, 11, 18)
        alt = {'a': {(d0 - datetime.timedelta(days=k)).isoformat(): {'h': 1, 'tipo': 'medido'} for k in range(100)}}
        for k, n in ((None, 60), (30, 30), (90, 90)):
            f = L.fechas_de(alt) if k is None else L.fechas_de(alt, k)
            self.assertEqual((len(f), f[-1]), (n, '2026-11-18'))

    def test_dias_de_la_variable(self):
        for v, n in ((None, 60), ('', 60), ('30', 30), ('90', 90), ('1', 1), ('91', 60), ('0', 60), ('-5', 60), ('4.5', 60), ('abc', 60), ('²', 60)):
            self.assertEqual(L.dias_de({} if v is None else {'LITORAL_DIAS': v}), n, repr(v))

    def test_main_pide_los_dias(self):
        """main pide &dias= a la function (sin red: pedir falso que anota y corta en las alturas)"""
        for env_dias, n in (({}, 60), ({'LITORAL_DIAS': '30'}, 30)):
            urls = []

            def falso(url, headers=None, timeout=90):
                urls.append(url)
                return b'{}'
            viejo, pausa, fd, pasados = L.pedir, L.PAUSA, L.fechas_de, []
            L.pedir, L.PAUSA = falso, 0
            L.fechas_de = lambda alt, dias=None: pasados.append(dias) or fd(alt, dias or 60)
            try:
                with tempfile.TemporaryDirectory() as d:
                    self.assertEqual(L.main(dict({'CRECIDAS_LITORAL_ON': 'si', 'LITORAL_SALIDA': d, 'LITORAL_TRABAJO': d}, **env_dias)), 1)
            finally:
                L.pedir, L.PAUSA, L.fechas_de = viejo, pausa, fd
            self.assertEqual(pasados, [n], 'las fechas salen de los mismos días que se piden')
            calado = [u for u in urls if 'que=calado' in u]
            self.assertEqual(len(calado), len(L.ZONAS))
            self.assertTrue(all(u.endswith(f'&dias={n}') for u in calado))

    def test_cmr_paginado(self):
        def item(i):
            return {'umm': {'GranuleUR': f'G{i}', 'RelatedUrls': [{'URL': f'https://x/G{i}_B01_WTR.tif'}]}}
        urls = []

        def falso(u):
            urls.append(u)
            n = int(u.rsplit('page_num=', 1)[1])
            return json.dumps({'items': [item(i) for i in range((n - 1) * 200, min(n * 200, 450))]}).encode()
        pausa, L.PAUSA = L.PAUSA, 0
        try:
            self.assertEqual(len(L.cmr_granulos((0, 0, 1, 1), '2026-10-01', '2026-12-29', falso)), 450)
        finally:
            L.PAUSA = pausa
        self.assertEqual(len(urls), 3)

    def test_fin_con_la_mitad(self):
        alt = {'a': {'2026-11-18': {'h': 1, 'tipo': 'medido'}, '2026-11-19': {'h': 1, 'tipo': 'pronostico'}, '2026-12-19': {'h': 1, 'tipo': 'pronostico'}},
               'b': {'2026-11-18': {'h': 1, 'tipo': 'medido'}, '2026-11-19': {'h': 1, 'tipo': 'pronostico'}}, 'c': {'2026-11-18': {'h': 1, 'tipo': 'medido'}}}
        self.assertEqual(L.fechas_de(alt)[-1], '2026-11-19', 'un solo puerto con pronóstico largo no estira el Litoral')

    def test_llave_apagada(self):
        self.assertEqual(L.main({'CRECIDAS_LITORAL_ON': 'no'}), 0)


class Firma(unittest.TestCase):
    def test_firma_justa(self):
        alt = {'a': {'2026-11-18': {'h': 1.0, 'tipo': 'medido'}, '2026-09-01': {'h': 2.0, 'tipo': 'medido'}}}
        f = ['2026-11-18']
        base = L.firma_de(alt, f, ['G1'], 'e1')
        alt['a']['2026-09-01']['h'] = 3.0
        self.assertEqual(base, L.firma_de(alt, f, ['G1'], 'e1'), 'una altura fuera de las fechas generadas no cambia la firma')
        self.assertNotEqual(base, L.firma_de(alt, f, ['G1', 'G2'], 'e1'), 'una pasada nueva de OPERA sí')
        self.assertNotEqual(base, L.firma_de(alt, f, ['G1'], 'e2'), 'un estático nuevo (calado, cajas) sí')
        self.assertEqual(base, L.firma_de(alt, f, ['G1'], 'e1'))


if __name__ == '__main__':
    unittest.main()
