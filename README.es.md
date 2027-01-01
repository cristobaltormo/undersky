<div align="center">

<img src="app/icon.png" alt="" width="84">

# undersky

**Fondos de iPhone que se redibujan solos con tus datos.**

Tu calendario, tu homelab, los días que quedan de año o cualquier cosa que puedas dibujar con HTML. Tu servidor vigila los datos, redibuja solo lo que cambia y avisa al iPhone, y un atajo pone la imagen nueva. No hay que abrir ni tocar nada. En tu propia máquina y sin crear ninguna cuenta.

[Empezar](#empezar) · [En el iPhone](#en-el-iphone) · [Escenas](#escenas) · [Documentación](#documentación) · [English](README.md)

<br>

<img src="docs/images/scenes.webp" alt="Cuatro fondos: un homelab como sistema solar, el mismo en eclipse cuando casa deja de responder, un calendario con lo próximo y un punto por cada día del año" width="100%">

</div>

<br>

## Qué hace

- **Cambia cuando cambian tus datos.** El servidor compara lo que ve cada fondo y solo dibuja si es distinto. El móvil nunca pregunta cada cierto tiempo.
- **Rápido y sin que se vea.** En iOS 27, una web app pequeña en la pantalla de inicio recibe un aviso y eso arranca el atajo, también con el móvil bloqueado y fuera de casa. En nuestras pruebas, el móvil pidió la imagen entre 1 y 2 segundos después del aviso.
- **Se entera si se cae casa.** Un servidor pequeño opcional, fuera de casa, guarda las últimas imágenes y pone una de «sin contacto» si el tuyo deja de dar señales. Sirve un solo fondo y, de las escenas incluidas, esa imagen la tiene `homelab`.
- **Tus datos se quedan contigo.** Las imágenes se dibujan en tu máquina. Las escenas corren en un navegador aislado, sin red, y solo reciben los campos que declaran.
- **Fácil de ampliar.** Una escena es una carpeta con una página web pequeña. Lo que hagas con HTML, CSS o canvas se convierte en fondo.

## Qué permite un iPhone

- **Lo automático es imagen fija.** Un atajo puede cambiar la foto del fondo sin preguntar, pero no ponerle movimiento.
- **El movimiento se pone a mano.** `animate` saca el vídeo de la escena para convertirlo en Live Photo. No se actualiza solo.

El proyecto es joven: la actualización automática se ha probado en un iPhone 17 con iOS 27.3.1 durante dos días. Aquí está [lo que se ha probado](docs/iphone.md#what-has-been-tested) y lo que no.

## Empezar

Hace falta Node 20.12 o posterior. Primero, una escena con datos de ejemplo:

```sh
git clone https://github.com/cristobaltormo/undersky && cd undersky
npm install && npx playwright install --with-deps chromium && npm run build
npx undersky preview calendar
```

La imagen queda en `output/`. Para dibujar las tuyas y servirlas:

```sh
cp config.example.yaml config.yaml
echo "UNDERSKY_TOKEN=$(openssl rand -hex 24)" > .env
npx undersky check
npx undersky serve --host 0.0.0.0
```

Cada fondo queda en `http://tu-servidor:8787/<token>/<nombre>/lock.png` y `/home.png`. El móvil tiene que llegar a esa dirección, desde tu red o por VPN. El token forma parte de ella: quien la tenga ve la imagen. El servidor habla HTTP sin cifrar, así que no lo abras a internet sin un proxy con HTTPS.

Con Docker, después de crear `config.yaml` y `.env`:

```sh
docker compose up -d
```

Así el puerto solo se publica en la propia máquina; cámbialo en `compose.yaml` para que llegue el móvil. [Instalación](docs/installation.md) explica Docker, systemd y el servidor del borde.

## En el iPhone

| Forma | Qué ves | Cuándo cambia | Qué pide |
|---|---|---|---|
| **[Web app](docs/iphone.md#web-app)** (recomendada) | Nada | Segundos después de que el servidor vea el cambio | iOS 27, un servidor pequeño fuera de casa con dominio y HTTPS, y un Mac una sola vez para firmar el atajo |
| **[Momentos del día](docs/iphone.md#moments-of-the-day)** | Nada | La próxima vez que cargues, llegues a casa, abras una app... | El atajo, y llegar a tu servidor en ese momento |
| **[App de avisos](docs/iphone.md#push-app)** | Una notificación, que puede ser silenciosa | Segundos después de que el servidor vea el cambio | iOS 27, una app como ntfy y llegar a tu servidor |

El servidor mira las direcciones cada `watch`, cinco minutos por defecto, y los ficheros al momento. Empieza por los momentos del día, que es lo más fácil de montar.

## Escenas

| Escena | Qué dibuja | Datos |
|---|---|---|
| `homelab` | Tu servidor es un sol y cada máquina gira a su alrededor, con su estado | Proxmox, o una lista propia |
| `calendar` | El mes y lo próximo que tienes | Cualquier calendario con dirección ICS (Google, iCloud, Nextcloud, Outlook), o una lista |
| `progress` | Un punto por cada día del año | Ninguno |

Un calendario, por ejemplo:

```yaml
wallpapers:
  calendar:
    scene: calendar
    watch: 30m
    data:
      events:
        url: ${CALENDAR_URL}
        as: ics
```

`npx undersky scenes` enseña todos los ajustes. [Hacer una escena](docs/scenes.md) explica cómo escribir una.

## Documentación

Está en inglés:

- [Instalación](docs/installation.md): Node, Docker, systemd y actualizar
- [Configuración](docs/configuration.md): todos los campos, fuentes de datos, calendarios y Proxmox
- [En el iPhone](docs/iphone.md): las tres formas paso a paso y qué mirar si no cambia
- [El borde](docs/edge.md): avisos al instante y saber cuándo se ha caído casa
- [Hacer una escena](docs/scenes.md)
- [Cómo funciona](docs/architecture.md)

## Colaborar

Se agradecen fallos, escenas y pruebas en otros iPhone: [CONTRIBUTING.md](CONTRIBUTING.md). Para vulnerabilidades, [SECURITY.md](SECURITY.md).

## Licencia

[MIT](LICENSE). Undersky no tiene relación con Apple.
