import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

export type RegistrationPasswordRequirement = 'uppercase' | 'lowercase' | 'digit' | 'symbol';

export function getMissingRegistrationPasswordRequirements(
  password: string,
): RegistrationPasswordRequirement[] {
  const missing: RegistrationPasswordRequirement[] = [];

  if (!/\p{Lu}/u.test(password)) missing.push('uppercase');
  if (!/\p{Ll}/u.test(password)) missing.push('lowercase');
  if (!/\p{Nd}/u.test(password)) missing.push('digit');
  if (!/[^\p{L}\p{Nd}]/u.test(password)) missing.push('symbol');

  return missing;
}

export const registrationPasswordPolicyValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const missingRequirements = getMissingRegistrationPasswordRequirements(
    String(control.value ?? ''),
  );

  return missingRequirements.length > 0
    ? { registrationPasswordPolicy: missingRequirements }
    : null;
};

export const registrationPasswordMatchValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const password = String(control.get('password')?.value ?? '');
  const confirmation = String(control.get('passwordConfirmation')?.value ?? '');

  if (!password || !confirmation || password === confirmation) return null;
  return { passwordMismatch: true };
};
