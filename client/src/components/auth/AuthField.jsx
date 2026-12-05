import FormField from '../common/FormField.jsx';
import Input from '../common/Input.jsx';
import PasswordInput from '../common/PasswordInput.jsx';

export default function AuthField({ form, name, label, description, type, ...props }) {
  const Control = type === 'password' ? PasswordInput : Input;
  return (
    <FormField label={label} description={description} error={form.formState.errors[name]?.message} required>
      <Control {...form.register(name)} {...props} type={type} />
    </FormField>
  );
}
