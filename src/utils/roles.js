export const isSchoolAdminRole = (user) => (user?.permissionRole || user?.role) === 'SCHOOL_ADMIN';
