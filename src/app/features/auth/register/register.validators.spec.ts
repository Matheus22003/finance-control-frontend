import { FormControl, FormGroup, Validators } from '@angular/forms';

import {
  getMissingRegistrationPasswordRequirements,
  registrationPasswordMatchValidator,
  registrationPasswordPolicyValidator,
} from './register.validators';

describe('registration password validators', () => {
  it('accepts a password that satisfies the BFF Identity policy', () => {
    expect(getMissingRegistrationPasswordRequirements('SenhaSegura123!')).toEqual([]);
  });

  it('recognizes Unicode uppercase and lowercase letters', () => {
    expect(getMissingRegistrationPasswordRequirements('Àbcdef1!')).toEqual([]);
  });

  it.each([
    ['Number-Letter (Nl)', '\u216b'],
    ['Other Number (No)', '\u00bd'],
  ])('matches Identity alphanumeric semantics for %s', (_category, character) => {
    expect(getMissingRegistrationPasswordRequirements(`Senha123${character}`)).toEqual([]);
    expect(getMissingRegistrationPasswordRequirements(`SenhaABC${character}!`)).toContain('digit');
  });

  it.each([
    ['missing uppercase', 'senha123!', 'uppercase'],
    ['missing lowercase', 'SENHA123!', 'lowercase'],
    ['missing digit', 'SenhaForte!', 'digit'],
    ['missing symbol', 'SenhaForte1', 'symbol'],
  ])('reports the %s requirement', (_description, password, missingRequirement) => {
    expect(getMissingRegistrationPasswordRequirements(password)).toContain(missingRequirement);
  });

  it('validates the password confirmation only after both fields have values', () => {
    const form = new FormGroup(
      {
        password: new FormControl(''),
        passwordConfirmation: new FormControl(''),
      },
      { validators: registrationPasswordMatchValidator },
    );

    expect(form.errors).toBeNull();
    form.controls.password.setValue('SenhaSegura123!');
    expect(form.errors).toBeNull();
    form.controls.passwordConfirmation.setValue('SenhaDiferente123!');
    expect(form.errors).toEqual({ passwordMismatch: true });
    form.controls.passwordConfirmation.setValue('SenhaSegura123!');
    expect(form.errors).toBeNull();
  });

  it('keeps the required and minimum length checks separate from password composition', () => {
    const control = new FormControl('', [
      Validators.required,
      Validators.minLength(8),
      registrationPasswordPolicyValidator,
    ]);

    expect(control.hasError('required')).toBe(true);
    control.setValue('curta');
    expect(control.hasError('minlength')).toBe(true);
    control.setValue('Senha123');
    expect(control.hasError('minlength')).toBe(false);
    expect(control.hasError('registrationPasswordPolicy')).toBe(true);
  });
});
