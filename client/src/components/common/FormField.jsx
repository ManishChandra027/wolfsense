import { Children, cloneElement, useId } from 'react';

export default function FormField({ label, id, required, description, error, children, className = '' }) {
  const generatedId = useId();
  const control = Children.only(children);
  const controlId = id ?? control.props.id ?? generatedId;
  const isRequired = required ?? control.props.required;
  const errorText = typeof error === 'string' ? error.trim() : '';
  const descriptionId = `${controlId}-description`;
  const errorId = `${controlId}-error`;
  const describedBy = [
    control.props['aria-describedby'],
    description && descriptionId,
    errorText && errorId,
  ].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`grid gap-2 ${className}`}>
      <label htmlFor={controlId} className="font-medium">
        {label}
        {isRequired && <span aria-hidden="true" className="ml-1 text-error-foreground">*</span>}
      </label>
      {cloneElement(control, {
        id: controlId,
        required: isRequired,
        'aria-invalid': errorText ? true : control.props['aria-invalid'],
        'aria-describedby': describedBy,
      })}
      {description && <p id={descriptionId} className="text-xs text-muted-foreground">{description}</p>}
      {errorText && <p id={errorId} role="alert" className="text-xs text-error-foreground">{errorText}</p>}
    </div>
  );
}
