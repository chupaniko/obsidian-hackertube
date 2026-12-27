# Hackertube

A shared feed of curated YouTube Shorts and TikTok videos with topic preferences.

## BRAT

In Obsidian, enable [BRAT](https://github.com/TfTHacker/obsidian42-brat), choose **Add beta plugin**, enter `https://github.com/chupaniko/obsidian-hackertube` and select the latest release. Enable **Hackertube** in Community plugins.

For manual installation, copy the assets from the [latest release](https://github.com/chupaniko/obsidian-hackertube/releases/latest) into `.obsidian/plugins/hackertube/`. Keep any existing data.json.

Локальная лента YouTube Shorts и TikTok для Obsidian. Плагин читает `resources/hackertube/catalog.json` и сохраняет прогресс и реакции в хранилище. Для TikTok используется официальный встроенный плеер; карточки обеих платформ идут в одной очереди и используют общие веса тем.

## Настройки

В Settings → Hackertube → Catalog and reactions folder укажите папку относительно корня хранилища. Закройте вкладки ленты и нажмите Apply. Плагин ищет `catalog.json` и `reactions.json` вместе. Для новой папки пример создаётся один раз. Прежние файлы остаются на месте. Для продолжения с прежними данными скопируйте их в новую папку до переключения. Файл реакций создаётся при первой реакции.

## Пробная лента

При первом включении Hackertube создаёт `resources/hackertube/catalog.json` из встроенного примера, если в этой папке ещё нет ни каталога, ни файла реакций. Существующий каталог сохраняется. Откройте ленту кнопкой с киноплёнкой или командой **Hackertube: Открыть ленту**.

Замените примеры своими записями или запишите `[]` для пустой ленты. Если удалить каталог, он не восстановится автоматически. Для ручного восстановления доступен [пример](demo/catalog.json).

Свайпай по боковой полосе или под видео. Внутри плеера жесты обрабатывает YouTube. Когда лента в фокусе, клавиши вверх и вниз переключают карточки на компьютере.

В демокаталоге десять Shorts для проверки свайпов. Каталог поддерживает канонические YouTube Shorts и TikTok URL. Поле `word` задаёт слово или выражение из речи, `plots` — необязательные темы ролика. Если `plots` отсутствует или пуст, темы выводятся из заголовка: часть после `|` отбрасывается, стоп-слова удаляются, остаётся до шести уникальных английских токенов.

## Прогресс

Лента по кругу показывает все записи с `archived: false`. Необязательная дата `srDue` в формате `YYYY-MM-DD` поднимает ролики со словами, которые пора повторять. Скилл может записывать дату в каталог. Для одного слова используется ближайшая дата среди неархивных записей. Лента подмешивает новые и давно просмотренные ролики. На обычном свайпе каталог остаётся в памяти, а на экране одновременно находятся текущая и две соседние карточки.

YouTube на компьютере учитывает просмотр после воспроизведения 80% уникальных фрагментов. Состояние звука и громкость сохраняются между роликами. На iOS используется штатное встраивание Obsidian, запуск со звуком запрашивается, а при блокировке автозапуска пользователь запускает видео кнопкой плеера. На Obsidian Desktop официальный плеер TikTok загружается как основная страница гостевого `<webview>` внутри карточки. На iOS и на Desktop без поддержки `<webview>` используется официальный iframe. YouTube на iOS и TikTok iframe автоматически отмечают просмотр после 80% уникальных фрагментов. Done остаётся доступной для ручной отметки. Счётчик `viewCount` и дата `lastViewedAt` обновляют ту же запись каталога. На пятом просмотре выставляется `archived: true`. Название и канал доступны на карточке.

Кнопка Archive рядом с Done сразу исключает ролик из ленты. Она записывает `archived: true` и сохраняет историю просмотров. Меню Reaction позволяет поставить Like, Dislike с редактированием тем или запретить рекомендации канала. Реакции YouTube и TikTok используют общие `likedPlots` и `dislikedPlots` в `resources/hackertube/reactions.json`; ручные изменения файла перечитываются в открытой ленте. Like проходит цикл `9 → 10 → 0 → 1`: при новом клике на значении 10 он сбрасывает счётчик и снимает с общих весов только вклад этого ролика. Счётчики выше 10 отображаются как 10, но сохраняются в файле до клика. Карта `likeContributions` сохраняет вклад каждого видео по темам и позволяет корректно сбросить его, даже если темы менялись между Like. Для старых файлов без этой карты прежний вклад оценивается по `customPlots` либо текущим темам видео.

Subscribe в меню Reaction сохраняет канал в `subscribedChannels` для следующих подборок YouTube или TikTok. Подписка повышает приоритет подходящих клипов при сопоставимой длительности и покрытии слова. Unsubscribe снимает приоритет.

На компьютере плеер запоминает выбранную громкость и состояние звука между роликами.

## Редакционный отбор Shorts

Ориентир — 2 000 уникальных YouTube Shorts суммарно по всему словарю. Начинай с авторов и серий, которые уже прошли редакционный отбор, или с рекомендаций конкретных роликов. Для каждого кандидата зафиксируй, какой сюжет, сцену или наблюдение стоит посмотреть. Используй готовые индексы речи, чтобы найти употребление и таймкод. Перед импортом проверь оригинальную английскую речь, значение выражения в контексте и воспроизведение во встроенном плеере. Каждому ID соответствует одна запись.

## Локальная предложка TikTok

Чтобы проверить ролик перед импортом, помести одну каноническую ссылку TikTok в блок `hackertube-tiktok` в заметке. В режиме чтения нажми «Проверить воспроизведение». Предпросмотр использует тот же плеер, что и карточка в ленте. Каталог и очередь при предпросмотре не записываются.

`scripts/tiktok_suggestions.py` хранит очередь в `~/.codex/hackertube/tiktok-suggestions.sqlite`; `ingest` принимает JSON-массив найденных или проверенных роликов из файла либо stdin, `list` показывает состояние очереди, `export` формирует запрос куратору из проверенных и ещё не импортированных URL. Внести найденные ссылки: `python3 scripts/tiktok_suggestions.py ingest candidates.json`. Посмотреть ожидание: `python3 scripts/tiktok_suggestions.py list --status pending`. Подготовить проверенную выборку: `python3 scripts/tiktok_suggestions.py export --catalog '/path/to/vault/resources/hackertube/catalog.json'`.

Для допуска нужны подтверждение английской речи (аудио или синхронные субтитры), подтверждение нужного значения, подтверждённое воспроизведение, `wordAt` внутри `durationSeconds` (не более 180 секунд), название и автор. Метаданные сами по себе не подтверждают воспроизведение. `scripts/update_catalog.py` планирует или сливает проверенные записи: `python3 scripts/update_catalog.py --help`; предложка также поддерживает `--help`. Импорт сохраняет существующую историю, даты повторения и архивный статус. Общие требования и журнал: [OpenSpec](openspec/specs/) и [WAL](openspec/WAL.md).

## Development and releases

Use Node.js 22. Run `npm ci`, `npm run build` and `npm test`. For local deployment set `OBSIDIAN_VAULT` to the vault path, run `npm run deploy:local` and reload the plugin.

Update manifest.json, versions.json, package.json, package-lock.json and CHANGELOG.md together. Push a tag matching the version (for example `0.3.6`) without a v prefix. GitHub Actions builds and publishes the release assets.

[MIT License](LICENSE)

For the TikTok queue set OBSIDIAN_VAULT or put the vault path on one line in the ignored .vault-path file. Otherwise the script uses the current directory.
