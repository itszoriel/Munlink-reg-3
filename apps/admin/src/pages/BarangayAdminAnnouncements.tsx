import BarangayAdminLayout from '../components/layout/BarangayAdminLayout'
import AnnouncementManager from '../components/AnnouncementManager'
import { useAdminStore } from '../lib/store'

export default function BarangayAdminAnnouncements() {
  const user = useAdminStore((s) => s.user)
  const barangayName = (user as any)?.admin_barangay_name || 'your barangay'
  return (
    <BarangayAdminLayout>
      <AnnouncementManager
        title="Barangay announcements"
        description={`Notices for residents of ${barangayName}.`}
      />
    </BarangayAdminLayout>
  )
}
