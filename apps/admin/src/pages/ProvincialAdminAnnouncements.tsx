import ProvincialAdminLayout from '../components/layout/ProvincialAdminLayout'
import AnnouncementManager from '../components/AnnouncementManager'

export default function ProvincialAdminAnnouncements() {
  return (
    <ProvincialAdminLayout>
      <AnnouncementManager
        title="Provincial announcements"
        description="Notices for all of Zambales, or for one municipality or barangay."
      />
    </ProvincialAdminLayout>
  )
}
