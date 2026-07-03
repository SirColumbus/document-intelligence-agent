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
    "mb-1 flex h-[21px] items-start text-[13px] font-normal normal-case leading-none tracking-normal text-[#b8b8b8]",
  fieldInput:
    "h-9 w-full rounded-md border border-white/35 bg-transparent px-[13px] py-1.5 text-[15px] font-normal text-[#f3f3f3] outline-none placeholder:font-light placeholder:text-[#9a9a9a] hover:border-white/55 focus:border-[#8f8f8f] focus:ring-0 disabled:cursor-not-allowed disabled:opacity-65",
  primaryButton:
    "mt-9 flex h-10 w-full items-center justify-center rounded-md bg-[#3DE99F] text-[14px] font-medium text-[#161616] shadow-none transition hover:bg-[#5AF0B3] focus:outline-none focus:ring-2 focus:ring-[#3DE99F]/45 disabled:cursor-not-allowed disabled:opacity-65",
  error:
    "mt-5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm leading-5 text-red-700",
  success:
    "mt-5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm leading-5 text-emerald-700"
} as const;
