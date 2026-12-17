// Toast — renders the HTML's #toast (role="status", aria-live="polite").
// Shows the current message from useToast for 3,200 ms, with a CircleCheck
// icon, bottom-right (above the voice orb on small screens, per the CSS).

import { useToast } from '../hooks/useToast';
import { Icon } from './Icon';

export function Toast() {
  const { message } = useToast();
  return (
    <div id="toast" role="status" aria-live="polite" className={message ? 'show' : ''}>
      {message ? (
        <>
          <Icon name="CircleCheck" size={18} />
          {message}
        </>
      ) : null}
    </div>
  );
}

export default Toast;
