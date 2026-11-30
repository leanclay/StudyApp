# Bound Together

Bound Together is a mobile-first scripture journaling app for couples. It includes mock journal and sharing data, structured scripture metadata, and Come Together schedules for 2025, 2026, and 2027.

## Run locally

```sh
npm install
npm run dev
```

Before deploying, validate the local datasets and build:

```sh
npm run test:data
npm run validate:data
npm run build
```

## Data sources

- Canon names: [official scripture index](https://www.churchofjesuschrist.org/study/scriptures?lang=eng).
- 2025–2027 weekly assignments: the official [Doctrine and Covenants 2025](https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church-doctrine-and-covenants-2025?lang=eng), [Old Testament 2026](https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church-old-testament-2026?lang=eng), and [New Testament 2027](https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church-new-testament-2027?lang=eng) manuals.
- Chapter and verse bounds: metadata derived from the [public-domain reference dataset](https://github.com/bcbooks/scriptures-json/tree/3bda76e40add4582165340ea6b1198dc6ad26ae1/reference). Only book names and verse counts are included in this app; no scripture text is included.