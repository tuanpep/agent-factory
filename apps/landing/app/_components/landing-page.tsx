import { DuckMark } from "@xone/ui/components/duck-mark";
import { localeLabels } from "@xone/ui/i18n/config";
import { useTranslations } from "next-intl";

import { COMMANDS, DOCS_URL, ISSUES_URL, SOURCE_URL } from "@/lib/links";
import { locales, type Locale } from "@/lib/locale";

import { CopyButton } from "./copy-button";
import { DuckScene } from "./duck-scene";
import { StationArt, stations } from "./factory-line";
import classes from "./landing-page.module.css";

const RULES = ["allow", "ask", "deny"] as const;
const REUSE = ["parts", "teams", "models"] as const;
const SPECS = [
  "models",
  "tools",
  "starts",
  "knowledge",
  "releases",
  "limits",
  "access",
  "storage",
] as const;
const QUESTIONS = ["timeout", "data", "restart", "code", "hosted"] as const;

export function LandingPage({
  locale,
  chatUrl,
  studioUrl,
}: {
  locale: Locale;
  chatUrl: string;
  studioUrl: string;
}) {
  const t = useTranslations("Landing");
  const languages = locales.map((value) => (
    <a
      key={value}
      href={`/${value}`}
      lang={value}
      hrefLang={value}
      aria-current={value === locale ? "true" : undefined}
    >
      {localeLabels[value]}
    </a>
  ));
  const sections = (
    <>
      <a href="#how">{t("nav.how")}</a>
      <a href="#specs">{t("nav.specs")}</a>
      <a href="#self-host">{t("nav.selfHost")}</a>
      <a href="#questions">{t("nav.questions")}</a>
      <a href={DOCS_URL}>{t("nav.docs")}</a>
    </>
  );

  return (
    <div className={classes.page}>
      <a href="#main" className={classes.skip}>
        {t("skip")}
      </a>

      <header className={classes.header}>
        <a href={`/${locale}`} className={classes.brand}>
          <DuckMark size={30} />
          Yellow Duck
        </a>
        <nav className={classes.sections} aria-label={t("nav.label")}>
          {sections}
        </nav>
        <div className={classes.apps}>
          {languages}
          <a href={chatUrl}>{t("openChat")}</a>
          <a href={studioUrl} className={classes.button}>
            {t("openStudio")}
          </a>
        </div>
        <details className={classes.menu}>
          <summary>{t("nav.menu")}</summary>
          <nav aria-label={t("nav.label")}>
            {sections}
            <a href={chatUrl}>{t("openChat")}</a>
            <a href={studioUrl}>{t("openStudio")}</a>
            {languages}
          </nav>
        </details>
      </header>

      <main id="main" tabIndex={-1}>
        <section className={classes.hero}>
          <div className={classes.pitch}>
            <h1>{t("hero.title")}</h1>
            <p>{t("hero.body")}</p>
            <div className={classes.actions}>
              <a href="#self-host" className={classes.primary}>
                {t("hero.start")}
              </a>
              <a href={SOURCE_URL} className={classes.button}>
                {t("hero.source")}
              </a>
            </div>
          </div>
          <DuckScene pauseLabel={t("hero.pause")} />
        </section>

        <section id="how" className={classes.band}>
          <div className={classes.intro}>
            <h2>{t("line.title")}</h2>
            <p>{t("line.body")}</p>
          </div>
          <ol className={classes.line}>
            {stations.map((station) => (
              <li key={station}>
                <StationArt station={station} />
                <h3>{t(`line.${station}.title`)}</h3>
                <p>{t(`line.${station}.body`)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={`${classes.band} ${classes.control}`}>
          <div className={classes.intro}>
            <h2>{t("control.title")}</h2>
            <p>{t("control.body")}</p>
          </div>
          <dl>
            {RULES.map((rule) => (
              <div key={rule}>
                <dt>{t(`control.${rule}.title`)}</dt>
                <dd>{t(`control.${rule}.body`)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={`${classes.band} ${classes.reuse}`}>
          <h2>{t("reuse.title")}</h2>
          <div>
            {REUSE.map((item) => (
              <article key={item}>
                <h3>{t(`reuse.${item}.title`)}</h3>
                <p>{t(`reuse.${item}.body`)}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="specs" className={`${classes.band} ${classes.tinted}`}>
          <div className={classes.intro}>
            <h2>{t("specs.title")}</h2>
          </div>
          <dl className={classes.specs}>
            {SPECS.map((spec) => (
              <div key={spec}>
                <dt>{t(`specs.${spec}.title`)}</dt>
                <dd>{t(`specs.${spec}.body`)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="self-host" className={`${classes.band} ${classes.host}`}>
          <div>
            <h2>{t("selfHost.title")}</h2>
            <p>{t("selfHost.body")}</p>
            <ul>
              <li>{t("selfHost.docker")}</li>
              <li>{t("selfHost.admin")}</li>
              <li>{t("selfHost.chat")}</li>
            </ul>
            <p>
              <a href={DOCS_URL}>{t("selfHost.docs")}</a>
            </p>
          </div>
          <div className={classes.terminal}>
            <div>
              <span>{t("selfHost.terminal")}</span>
              <CopyButton
                text={COMMANDS}
                labels={{
                  copy: t("copy.copy"),
                  copied: t("copy.copied"),
                  failed: t("copy.failed"),
                }}
              />
            </div>
            <pre tabIndex={0} aria-label={t("selfHost.terminal")}>
              <code>{COMMANDS}</code>
            </pre>
          </div>
        </section>

        <section
          id="questions"
          className={`${classes.band} ${classes.questions}`}
        >
          <h2>{t("questions.title")}</h2>
          <div>
            {QUESTIONS.map((question) => (
              <details key={question}>
                <summary>{t(`questions.${question}.title`)}</summary>
                <p>{t(`questions.${question}.body`)}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className={classes.footer}>
        <span className={classes.brand}>
          <DuckMark size={26} />
          Yellow Duck
        </span>
        <nav aria-label={t("footer.label")}>
          <a href={chatUrl}>{t("openChat")}</a>
          <a href={studioUrl}>{t("openStudio")}</a>
          <a href={DOCS_URL}>{t("nav.docs")}</a>
          <a href={SOURCE_URL}>{t("footer.source")}</a>
          <a href={ISSUES_URL}>{t("footer.issues")}</a>
        </nav>
        <nav aria-label={t("footer.language")}>{languages}</nav>
      </footer>
    </div>
  );
}
