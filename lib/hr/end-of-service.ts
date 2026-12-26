// Kuwait Labor Law No. 6/2010 - Article 51
export function calcIndemnity(joinDate: Date, lastDay: Date, monthlySalary: number, terminationType: string) {
  const msPerDay = 86400000;
  const totalDays = Math.floor((lastDay.getTime() - joinDate.getTime()) / msPerDay);
  const serviceYears = totalDays / 365;

  // Daily wage = monthly salary / 26
  const dailyWage = monthlySalary / 26;

  // Gross indemnity: first 5 years = 15 days/year, above 5 = 30 days/year
  let grossDays = 0;
  if (serviceYears <= 5) {
    grossDays = serviceYears * 15;
  } else {
    grossDays = 5 * 15 + (serviceYears - 5) * 30;
  }

  // Resignation deduction based on tenure
  let deductionPct = 100;
  if (terminationType === "RESIGNATION") {
    if (serviceYears < 3) deductionPct = 0;
    else if (serviceYears < 5) deductionPct = 50;
    else if (serviceYears < 10) deductionPct = 75;
    else deductionPct = 100;
  }

  const grossIndemnity = grossDays * dailyWage;
  const netIndemnity = (grossIndemnity * deductionPct) / 100;

  return {
    serviceDays: totalDays,
    serviceYears: Math.round(serviceYears * 100) / 100,
    dailyWage: Math.round(dailyWage * 1000) / 1000,
    grossIndemnity: Math.round(grossIndemnity * 1000) / 1000,
    deductionPct,
    netIndemnity: Math.round(netIndemnity * 1000) / 1000,
  };
}

/** An error whose message can be shown to the user as is. */
export class IndemnityError extends Error {}

interface Move { fromCompanyId: string; toCompanyId: string; date: Date; serviceMode: string; baseSalary: unknown }
interface ServedEmployee { companyId: string; joinDate: Date | null; baseSalary: unknown; transfers: Move[] }
interface Stay { companyId: string; from: Date; to: Date }

const days = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86400000));
const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * What one company owes an employee at the end of service.
 *
 * A move marked SPLIT keeps the service continuous: the indemnity is worked out once on the whole
 * service and each company bears its share of the days. A move marked NEW ends the service in the
 * old company on that date, on the salary of that day, and starts a new one in the new company.
 */
export function companyIndemnity(employee: ServedEmployee, companyId: string, lastWorkingDay: Date, terminationType: string) {
  if (!employee.joinDate) throw new IndemnityError("تاريخ الالتحاق غير مسجل للموظف");

  const services: { stays: Stay[]; endedOn: Date | null; salary: unknown }[] = [];
  let stays: Stay[] = [];
  // Moves are whole days, so the shares only add up when the service starts on one too.
  let from = employee.transfers.length ? new Date(employee.joinDate.toISOString().slice(0, 10)) : employee.joinDate;
  for (const move of employee.transfers) {
    stays.push({ companyId: move.fromCompanyId, from, to: move.date });
    from = move.date;
    if (move.serviceMode === "NEW") { services.push({ stays, endedOn: move.date, salary: move.baseSalary }); stays = []; }
  }
  // Without a move the company asked about is used as before, also when it only sponsors the employee.
  stays.push({ companyId: employee.transfers.length ? employee.companyId : companyId, from, to: lastWorkingDay });
  services.push({ stays, endedOn: null, salary: employee.baseSalary });

  const service = [...services].reverse().find((s) => s.stays.some((stay) => stay.companyId === companyId));
  if (!service) throw new IndemnityError("الموظف لم يعمل في هذه الشركة");
  const start = service.stays[0].from; const end = service.endedOn ?? lastWorkingDay;
  if (end < service.stays[service.stays.length - 1].from) throw new IndemnityError("آخر يوم عمل قبل تاريخ نقل الموظف");
  if (!Number(service.salary)) throw new IndemnityError("الموظف لا يملك راتب أساسي مسجل");

  const total = calcIndemnity(start, end, Number(service.salary), terminationType);
  if (total.serviceDays < 365) throw new IndemnityError("مدة الخدمة أقل من سنة — لا يستحق مكافأة");

  // The last company takes what rounding leaves, so the shares always add up to the total.
  const companies = [...new Set(service.stays.map((stay) => stay.companyId))];
  const served = companies.map((id) => service.stays.filter((stay) => stay.companyId === id).reduce((sum, stay) => sum + days(stay.from, stay.to), 0));
  const index = companies.indexOf(companyId);
  const share = (amount: number) => {
    const parts = served.map((d) => round((amount * d) / total.serviceDays));
    return index === companies.length - 1 ? round(amount - parts.slice(0, -1).reduce((a, b) => a + b, 0)) : parts[index];
  };
  const isShared = companies.length > 1; const serviceDays = isShared ? served[index] : total.serviceDays;
  return {
    ...total, from: start, to: end, serviceDays, serviceYears: Math.round((serviceDays / 365) * 100) / 100,
    grossIndemnity: isShared ? share(total.grossIndemnity) : total.grossIndemnity, netIndemnity: isShared ? share(total.netIndemnity) : total.netIndemnity,
    isShared, endedOnTransfer: service.endedOn !== null, salary: Number(service.salary),
    total: { serviceDays: total.serviceDays, grossIndemnity: total.grossIndemnity, netIndemnity: total.netIndemnity },
    note: isShared ? `نصيب الشركة: ${serviceDays} يوم من ${total.serviceDays}، والمكافأة الكاملة ${total.netIndemnity.toFixed(3)}` : service.endedOn ? "خدمة انتهت بنقل الموظف لشركة أخرى" : null,
  };
}
