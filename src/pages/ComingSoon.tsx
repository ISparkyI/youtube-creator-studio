import type { Page } from "../App";

const INFO: Partial<Record<Page, { title: string; steps: string[] }>> = {
  pipeline: {
    title: "Виробництво — етап 3",
    steps: [
      "Кнопка «Нове відео» за патерном каналу",
      "Ідеї → код симуляцій → перевірка → запис → прев'ю → назва та опис",
      "Смуги прогресу для кожного етапу, час що минув і скільки лишилось",
      "Готова папка до викладання та слот у календарі",
    ],
  },
  assistant: {
    title: "Асистент Claude — етап 3",
    steps: [
      "Чат із Claude прямо в програмі",
      "Ліміти підписки: 5-годинний і тижневий у відсотках",
      "Пам'ять каналу: стиль, правила, формули назв, що зайшло",
      "Claude працює з файлами твоїх Unity-проєктів",
    ],
  },
};

export default function ComingSoon({ page }: { page: Page }) {
  const info = INFO[page];
  if (!info) return null;
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <h3>{info.title}</h3>
      <div className="sub mb">Цей розділ з'явиться в наступних оновленнях: програма підтягне їх сама.</div>
      <div className="placeholder-steps">
        {info.steps.map((s, i) => (
          <div key={i} className="step"><div className="n">{i + 1}</div><div>{s}</div></div>
        ))}
      </div>
    </div>
  );
}
