const timezone = 'America/Sao_Paulo';
const date = new Intl.DateTimeFormat('pt-BR', { timeZone: timezone, day: '2-digit', month: '2-digit', year: 'numeric' });
const time = new Intl.DateTimeFormat('pt-BR', { timeZone: timezone, hour: '2-digit', minute: '2-digit' });
const quantity = new Intl.NumberFormat('pt-BR');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });

export const unavailable = '—';
export const pdfDate = (value: Date) => date.format(value);
export const pdfTime = (value: Date) => time.format(value);
export const pdfDateTime = (value: Date) => `${pdfDate(value)} às ${pdfTime(value)}`;
export const pdfPeriod = ({ start, end }: { start: Date; end: Date }) =>
  `${pdfDate(start)} a ${pdfDate(new Date(end.getTime() - 1))}`;
export const pdfNumber = (value?: number | null) => value == null ? unavailable : quantity.format(value);
export const pdfMoney = (value?: number | null) => value == null ? unavailable : money.format(value);
export const pdfPercent = (value?: number | null) => value == null ? unavailable : percent.format(value);
