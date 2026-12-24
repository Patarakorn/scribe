import { deleteSave } from '@/lib/save';
import { useAuth } from '@/providers/auth';
import { useToast } from '@/providers/toast';

/** Deleting a save from a list: it goes at once, and the toast offers Undo (PRD 6.4). */
export function useDeleteSave(): (itemId: string) => void {
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  return (itemId) => {
    if (!userId) return;
    void deleteSave(userId, itemId).then((result) => {
      if (!result.ok) {
        toast.show({ text: 'Couldn’t delete that. Try again.' });
        return;
      }
      toast.show({
        text: 'Deleted',
        actions: [
          {
            label: 'Undo',
            onPress: () =>
              void result.undo().then((ok) => {
                if (!ok) toast.show({ text: 'Couldn’t bring it back.' });
              }),
          },
        ],
      });
    });
  };
}
