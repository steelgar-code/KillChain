# Languages of the game

Status: English and Ukrainian are built (Builds 25 and 26). The owner still
reviews the Ukrainian wording (step L3). A third language needs only a new text
file and one entry in a list (section 4).

## 1. How it works

| Topic | Decision |
| --- | --- |
| Text files | Every player-facing text is in `src/client/i18n/en.ts` and `uk.ts`. `en.ts` defines the type, so a missing or misspelled Ukrainian text is a compile error. No library. |
| Using a text | Code reads `txt.dock.endTurn` when it draws, never at module load, so a switch needs only a new render. |
| Sentences with values | Each is a function of its values, so every language chooses its own word order. |
| Plurals | `Intl.PluralRules`: 1 хід, 2 ходи, 5 ходів. |
| Grammatical cases | Log lines name a unit first, in its base form, and then say what happened: `FPV 4 · Підри: знищено (75%).` Nothing has to agree with the gender of a name, so a name can be changed in one place. |
| Names in `src/data` | Stay in English for the simulator; the client takes names from the text file by kind. |
| Choosing the language | The stored choice, else the first language of the browser that the game has, else English. The switch is in the Menu under Settings; it works at once and is remembered apart from the saved game (`src/client/language.ts`). |
| Field log | Lines are saved as text: after a switch, old lines stay in their language. |
| Page | `<html lang>` and the names read aloud by screen readers follow the language. The game's name stays `Kill Chain`. |
| Shortcuts | A letter key counts by its place on a keyboard without Latin letters: `T` is the same key as `Е`. |
| Fonts | Barlow has no Cyrillic letters. Ukrainian uses **Fira Sans Condensed** and **Fira Sans Extra Condensed** (open license), chosen for their proper Ukrainian letter shapes; Sofia Sans was tried first and draws д, т and в in the Bulgarian way. The browser loads only the fonts it needs. |

## 2. Style of the Ukrainian text

- The player is addressed as **ти** (owner decision).
- Buttons use the infinitive: `Скасувати`, `Летіти в точку`.
- As short as the English text: skim-friendly, numbers first.
- `FPV` and `HP` stay in Latin letters. Keys keep their names.
- Text is usually longer than in English, so tight places have a short form:
  `Крило 1` for a numbered Розвідкрило, `Хв 3/10` in the top bar, `ПН-ЗАХІД`
  on the edge of the map.

## 3. Glossary

Labels in **bold** were given by the owner.

| English | Ukrainian | English (letter) | Ukrainian (letter) |
| --- | --- | --- | --- |
| FPV spot | Позиція FPV | Infantry (I) | **Підри** (П) |
| Recon wing | **Розвідкрило** | Raider (R) | **Мотопідр** (М) |
| Outpost | **СП**, in full **Спостережний Пункт** | Armor (T) | Броня (Б) |
| Truck | Вантажівка | AA team (A) | **Перехоплювачі** (Х) |
| Warehouse | Склад | EW truck (E) | **РЕБ прикриття** (Р) |
| UAV | БпЛА | Scout drone (S) | **Підркрило** (К) |
| Supply | Постачання | Sapper (not in the game now) | Сапер (С) |
| Wave / Turn | Хвиля / Хід | Hold fire | **Тільки розвідка** |
| END TURN | ЗАВЕРШИТИ ХІД | START WAVE | ПОЧАТИ ХВИЛЮ |
| STRIKE | УДАР | Undo | Назад |
| Hit chance | **Шанс враження** | Revealed / hidden | Виявлено / приховано |
| Go to spot | Летіти в точку | Recall | Повернути |
| Follow | Стежити | Fly through | Летіти далі |
| Auto-launch | Автозапуск | Wait for order | Чекати наказу |
| Auto-strike | Автоудар | | |
| Harder to hit (−20%) | Важче влучити (−20%) | Slows trucks (×2) | Сповільнює вантажівки (×2) |
| Wing detection chance (55%) | **Шанс виявлення крилом (55%)** | Slows vehicles (×2) | **Сповільнює техніку (×2)** |
| Preferred for infiltration | **Зручно для інфільтрації** | Slows everyone (×1.5) | **Сповільнює всіх (×1,5)** |
| Target lost | Ціль втрачено | Stop following | Припинити стеження |
| Search (FPV scouting) | Пошук | Find 35–50% / then hit 55–75% | **Виявлення** / **Шанс враження** |
| Cover | Захист | Install the game | Встановити гру |
| Plan mission | Спланувати місію | Edit mission | Змінити місію |
| Difficulty | Складність | Easy / Normal / Hard | Легко / Звичайно / Важко |
| Likely plan: Raid | Імовірний план: Рейд | Assault / Breakthrough | Штурм / Прорив |
| March | Марш | Attack plan | План атаки |
| Newbie / Trained | Новачок / Навчений | Veteran / Elite | Ветеран / Еліта |
| Landing accident | Аварія при посадці | Experience | Досвід |
| Survival | Виживання | Continue in Survival? | Продовжити у «Виживанні»? |

The letters on the map are unique per kind. Three names start with П, so
Перехоплювачі has Х and Підркрило has К.

## 4. Adding a language

1. Copy `src/client/i18n/en.ts` to a new file and translate it. Texts of How to
   play and the glossary carry light markup (`**strong**`, `*name of a
   control*`, `` `key` ``, drawn by `rich` in `ui/widgets.ts`); keep it, and
   name controls exactly as their buttons do.
2. Add the file to `LANGUAGES` and its id to `LanguageId` in
   `src/client/i18n/index.ts`. The Menu shows it by its `ownName`.
3. If Barlow has not all letters of the language, import a font in `main.ts`
   and set `--font` and `--cond` for `:root[lang='..']` in `styles.css` and
   `mapFont` in the text file.

## 5. Checks

- `tests/client/i18n-source.test.ts`: no text in the client outside the
  language files.
- `tests/client/i18n.test.ts`, for every language: no empty text, unique enemy
  letters, controls named in How to play exist under that name. For Ukrainian:
  plural forms, and no English word left on any screen, in the names read aloud
  or in the log.
- `tests/client/text.test.ts`: every event and reject reason in both languages.
- `e2e/smoke.spec.ts`: Ukrainian on a phone starts from the browser language,
  fits 390 and 360 px, and keeps a switch after a reload.
