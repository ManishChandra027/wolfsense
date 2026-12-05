import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import Button from './Button.jsx';
import Input from './Input.jsx';

export default function PasswordInput({ visibilityLabel = 'password', disabled, className = '', ...props }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} disabled={disabled} type={visible ? 'text' : 'password'} className={`pr-12 ${className}`} />
      <Button
        variant="ghost"
        size="sm"
        className="absolute inset-y-1 right-1"
        disabled={disabled}
        aria-label={`${visible ? 'Hide' : 'Show'} ${visibilityLabel}`}
        icon={visible ? <EyeOff /> : <Eye />}
        onClick={() => setVisible((value) => !value)}
      />
    </div>
  );
}
