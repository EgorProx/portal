# MKPS Network Manager (`portal`)

Децентрализованная система управления виртуальными сетями на базе WireGuard для Linux. Проект объединяет встраиваемую библиотеку туннелирования, сетевой агент с локальной веб-панелью, автономный HTTPS-координатор и сервер-посредник (relay) для обхода сложных NAT.

## Основные возможности

- **Туннелирование WireGuard в userspace** — крейт `wireguard` на основе адаптированного BoringTun 0.7.1 с многопоточной обработкой пакетов, управлением TUN-интерфейсом и контролем TCP-доступа на уровне устройства.
- **Прямое P2P-соединение и обход NAT** — автоматическое обнаружение LAN-адресов, встроенный в координатор STUN-сервер, UDP hole punching, проверка прямого пути и восстановление канала.
- **Резервная передача через реле** — при невозможности установить прямой P2P-канал трафик прозрачно перенаправляется через сервер-реле координатора с сессионной авторизацией (`relay-protocol`).
- **Автономный HTTPS-координатор** — регистрация пользователей и устройств, хранение состояния в SQLite, генерация карт сети, межпользовательские запросы доступа, политики портов и long polling.
- **Веб-панель управления** — локальный интерфейс агента (`http://127.0.0.1:51821/`) без отдельной сборки фронтенда: граф сети, статусы прямых и релейных соединений, управление правами доступа, удалённый терминал (`xterm.js`) с выбором системного пользователя и удалённый файловый менеджер с настройкой корневой директории.
- **Интерактивный мастер настройки** — CLI-мастер `portal-coordinator setup` для первичного развёртывания координатора, TLS, реле и службы `systemd`.

## Структура проекта

| Каталог | Назначение |
| :--- | :--- |
| `wireguard/` | Библиотека `Device`, работа с TUN/UDP, P2P-маршрутизация, клиентский транспорт реле и локальный форк `vendor/boringtun` |
| `runtime/` | Сетевой агент Linux, локальный HTTP API, модули удалённого терминала и файлового сервиса, веб-панель (`runtime/web/`) и интеграционные скрипты (`runtime/scripts/`) |
| `cli/` | Единый исполняемый файл `portal`: запуск агента, открытие веб-панели и диагностические команды |
| `coordinator/` | Автономный HTTPS-координатор, STUN, сервер-реле, SQLite-хранилище и CLI-мастер `setup` |
| `net/` | Общие модели данных, HTTPS-клиент координатора, валидация и компиляция политик доступа |
| `relay-protocol/` | Протокол кадрирования и аутентификации сессий между агентом и сервером-реле |
| `docs/` | Технические спецификации архитектуры, протоколов и UX |

## Требования

- Linux с поддержкой `/dev/net/tun` и утилитой `iproute2`
- Rust и Cargo (для сборки из исходного кода)
- Права суперпользователя (`sudo`) для создания TUN-интерфейса и настройки маршрутов
- Python 3 (для запуска интеграционных проверочных скриптов)

## Сборка и запуск

### 1. Координатор и сервер-реле

Соберите координатор и запустите интерактивный мастер первоначальной настройки:

```sh
cargo build --release -p portal-coordinator
target/release/portal-coordinator setup
```

Для установки в качестве службы `systemd` выполните мастер с правами `sudo`. При первом запуске автоматически инициализируются сеть и учётная запись администратора `admin`.

### 2. Сетевой агент и веб-панель

Соберите единый бинарник `portal` и запустите агент с автоматической выдачей ссылки входа в веб-панель:

```sh
cargo build --release -p portal-cli
sudo target/release/portal web
```

Если агент ещё не запущен, команда поднимет его в текущем терминале и выведет готовую ссылку для входа на `http://127.0.0.1:51821/`. Остановка выполняется через `Ctrl+C`.

### 3. Основные команды CLI

Запуск агента вручную с заданным адресом TUN-интерфейса и диагностика через локальный API:

```sh
sudo target/release/portal keygen
sudo target/release/portal run --address 10.20.0.1/24
```

Управление пирами и просмотр состояния из другого терминала:

```sh
sudo target/release/portal peer upsert \
  --api 127.0.0.1:51821 \
  --token-file /run/portal.token \
  --public-key PUBLIC_KEY_HEX \
  --endpoint 198.51.100.10:51820 \
  --keepalive 25 \
  --allowed-ip 10.20.0.2/32
sudo target/release/portal status --api 127.0.0.1:51821 --token-file /run/portal.token
sudo target/release/portal list --api 127.0.0.1:51821 --token-file /run/portal.token
sudo target/release/portal peer-stats --api 127.0.0.1:51821 --token-file /run/portal.token --public-key PUBLIC_KEY_HEX
sudo target/release/portal shutdown --api 127.0.0.1:51821 --token-file /run/portal.token
```

## Локальный HTTP API

Агент слушает loopback-интерфейс (`127.0.0.1:51821`) и принимает запросы `POST /api/v1/command` с заголовком `Authorization: Bearer <token>`. Поддерживаются операции `status`, `health`, `stats`, `list`, `peer_upsert`, `peer_remove`, `peer_stats`, `endpoint_set`, `endpoint_clear`, `connect` и `shutdown`.

```js
const response = await fetch("http://127.0.0.1:51821/api/v1/command", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ operation: "status" }),
});
const result = await response.json();
```

## Использование библиотеки `wireguard`

Базовая единица управления в крейте `wireguard` — структура `Device`, владеющая TUN-интерфейсом, UDP-сокетами, таблицей пиров и рабочими потоками:

```rust
use portal::{AllowedIp, Device, DeviceConfig, PeerConfig, PeerKey};
use std::time::Duration;

fn run(device_key: PeerKey, peer_key: PeerKey) -> Result<(), Box<dyn std::error::Error>> {
    let mut config = DeviceConfig::new(
        device_key,
        "0.0.0.0:51820".parse()?,
        "wg0",
    );
    config.workers = 4;

    let mut device = Device::new(config)?;
    let allowed_ip: AllowedIp = "10.20.0.0/24".parse()?;
    device.upsert_peer(PeerConfig {
        public_key: peer_key,
        preshared_key: None,
        endpoint: Some("198.51.100.10:51820".parse()?),
        persistent_keepalive: Some(Duration::from_secs(25)),
        allowed_ips: vec![allowed_ip],
    })?;

    device.shutdown()?;
    Ok(())
}
```

Параметры `DeviceConfig` включают `dual_stack` (включён по умолчанию), число рабочих потоков `workers` (1..256) и порог защиты от флуда рукопожатиями `handshake_rate_limit` (по умолчанию 100 в секунду). Назначение IP-адресов, MTU и системных маршрутов выполняется на стороне вызывающего приложения или сетевого агента `runtime`.

## Тестирование

Модульные и интеграционные тесты workspace:

```sh
cargo test --workspace
```

Проверка совместимости с модулем WireGuard ядра Linux (требуются `iproute2`, `wireguard-tools`, `ping` и права `root`):

```sh
cargo build -p portal --example wireguard_interop
sudo ./wireguard/scripts/check-kernel-interop.sh
sudo WITH_PSK=1 ./wireguard/scripts/check-kernel-interop.sh
```

Сквозные проверки управляемого режима, веб-панели, реле, терминала и файлового менеджера:

```sh
python3 runtime/scripts/check-defaults.py
python3 runtime/scripts/check-managed.py
python3 runtime/scripts/check-web.py
python3 runtime/scripts/check-web-network.py
```

## Документация API (Swagger UI)

API координатора описан в формате OpenAPI 3.0.3 в файле [coordinator/openapi.json](coordinator/openapi.json) (25 операций для работы с учётными записями, устройствами, политиками и запросами доступа, а также согласования соединений).

Для локального просмотра интерактивной документации Swagger UI требуются Node.js и npm:

```sh
cd docs/swagger
npm ci
npm start
```

После запуска откройте `http://127.0.0.1:8086/` в браузере. Для просмотра схемы запускать координатор не требуется.

## Документация

- [Управляемый runtime и параметры запуска](docs/RUNTIME.md)
- [HTTPS-координатор и протокол взаимодействия](docs/COORDINATOR.md)
- [План развития сетевой подсистемы](docs/NETWORK_PLAN.md)
- [Архитектура сервера-реле](docs/RELAY_PLAN.md)
- [Спецификация UX веб-панели](docs/WEB_UX.md)
- [Удалённый терминал](docs/REMOTE_TERMINAL_PLAN.md)
- [Удалённый файловый менеджер](docs/REMOTE_FILE_EXPLORER_PLAN.md)
