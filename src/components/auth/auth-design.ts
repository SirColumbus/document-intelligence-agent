export const AUTH_EMAIL_LABEL = "ENTER EMAIL ADDRESS";
export const AUTH_EMAIL_PLACEHOLDER = "me@example.com";
export const AUTH_FULL_NAME_LABEL = "FULL NAME";
export const AUTH_FULL_NAME_PLACEHOLDER = "Enter your full name";
export const AUTH_PASSWORD_LABEL = "PASSWORD";
export const AUTH_PASSWORD_PLACEHOLDER = "Enter your password";

export const authFormClasses = {
  fieldGroup:
    "mb-7",
  fieldLabel:
    "mb-1 flex h-[21px] items-start text-[13px] font-normal normal-case leading-none tracking-normal text-stone-600",
  fieldInput:
    "h-9 w-full rounded-md border border-stone-300 bg-white px-[13px] py-1.5 text-[15px] font-normal text-stone-950 outline-none placeholder:font-light placeholder:text-stone-400 hover:border-stone-400 focus:border-stone-500 focus:ring-0 disabled:cursor-not-allowed disabled:opacity-65",
  primaryButton:
    "mt-9 flex h-10 w-full items-center justify-center rounded-md bg-stone-950 text-[14px] font-medium text-white shadow-none transition hover:bg-stone-800 focus:outline-none focus:ring-2 focus:ring-stone-400 disabled:cursor-not-allowed disabled:opacity-65",
  error:
    "mt-5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm leading-5 text-red-700",
  success:
    "mt-5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm leading-5 text-emerald-700"
} as const;
